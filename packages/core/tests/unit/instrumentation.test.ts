import { runInNewContext } from "node:vm";
import { fromPartial } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import type { ClientSession, Db } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import type { JobHandler } from "@/jobs";
import type { WorkerOptions } from "@/scheduler";
import { Monque } from "@/scheduler/monque.js";
import type { MonqueInstrumentation, MonqueOptions } from "@/scheduler/types.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { recordOperations } from "@tests/setup/telemetry.js";

const NAME = "email";

const makeScheduler = (options: MonqueOptions) => {
  const { collection, mockCollection } = createMockContext();
  mockCollection.insertOne.mockResolvedValue({ acknowledged: true, insertedId: new ObjectId() });

  const scheduler = new Monque(fromPartial<Db>({ collection: () => collection }), {
    skipIndexCreation: true,
    ...options,
  });

  return { scheduler, mockCollection };
};

/** Start a scheduler that finds one job. The caller mocks how the job's result is stored. */
const runJob = async (
  options: MonqueOptions,
  handler: JobHandler,
  workerOptions?: WorkerOptions,
) => {
  const { scheduler, mockCollection } = makeScheduler(options);
  const close = vi.fn<() => Promise<void>>().mockResolvedValue();
  const due = [{ worker: NAME, nextRunAt: new Date(0) }];
  mockCollection.aggregate
    .mockReturnValueOnce(fromPartial({ close, toArray: async () => await Promise.resolve(due) }))
    .mockReturnValue(fromPartial({ close, toArray: async () => await Promise.resolve([]) }));
  mockCollection.findOneAndUpdate
    .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: NAME }))
    .mockResolvedValue(null);
  await scheduler.initialize();
  scheduler.register(NAME, handler, { concurrency: 1, ...workerOptions });

  return { scheduler, mockCollection };
};

type Observer = MonqueInstrumentation["start"];

const broken = (): never => {
  throw new Error("observer unavailable");
};

const reject = async (): Promise<never> => {
  await Promise.resolve();

  return broken();
};

const ignore = vi.fn<() => void>();

const faultyObservers = [
  { fault: "throws when it starts", start: broken },
  {
    fault: "throws before it runs the operation",
    start: () => ({ run: broken, end: ignore }),
  },
  {
    fault: "throws after it runs the operation",
    start: () => ({
      run: (body) => {
        body();

        broken();
      },
      end: ignore,
    }),
  },
  {
    fault: "never runs the operation",
    start: () => ({ run: vi.fn<() => never>(), end: ignore }),
  },
  {
    fault: "runs the operation twice",
    start: () => ({
      run: (body) => {
        body();
        body();
      },
      end: ignore,
    }),
  },
  {
    fault: "runs the operation later",
    start: () => ({
      run: (body) => {
        setImmediate(() => {
          body();
        });
        broken();
      },
      end: ignore,
    }),
  },
  {
    fault: "throws when the operation ends",
    start: () => ({
      run: (body) => {
        body();
      },
      end: broken,
    }),
  },
  {
    fault: "rejects while the operation runs and when it ends",
    start: () => ({ run: reject, end: reject }),
  },
] satisfies readonly { readonly fault: string; readonly start: Observer }[];

describe("instrumentation", () => {
  it("relates the operations of a job, and starts background work outside of its caller", async () => {
    const { find, instrumentation, surrounding } = recordOperations();
    const order: (string | undefined)[] = [];
    const handled = Promise.withResolvers<string | undefined>();

    const { scheduler } = await runJob(
      { instrumentation },
      async () => {
        order.push(surrounding.getStore());
        await Promise.resolve();
        handled.resolve(surrounding.getStore());
      },
      { schema: { "~standard": { version: 1, vendor: "test", validate: (value) => ({ value }) } } },
    );

    await surrounding.run("request", async () => {
      await scheduler.enqueue(NAME, {});
      scheduler.start();
    });
    order.push(await handled.promise);
    await scheduler.dispose();

    expect(order).toStrictEqual(["worker", "worker"]);
    expect(find("intake.enqueue")).toMatchObject({ parent: "request", background: false });
    expect(find("dispatch")).toMatchObject({ background: true });
    expect(
      (["claim.acquire", "execution", "validation", "worker", "result.complete"] as const).map(
        (operation) => [find(operation)?.parent, find(operation)?.background],
      ),
    ).toStrictEqual([
      ["dispatch", false],
      ["dispatch", false],
      ["execution", false],
      ["execution", false],
      ["execution", false],
    ]);
  });

  it("reports recovery as background work", async () => {
    const { find, instrumentation, surrounding } = recordOperations();
    const failure = new Error("database unavailable");
    const { scheduler, mockCollection } = makeScheduler({ instrumentation });
    mockCollection.updateMany.mockRejectedValue(failure);
    await surrounding.run("request", async () => {
      await expect(scheduler.initialize()).rejects.toThrow("database unavailable");
    });
    expect(find("recovery")).toMatchObject({ background: true });
    expect(find("recovery")?.result).toMatchObject({ outcome: "failure", error: failure });
  });

  it.each(["validation", "worker", "result.complete", "result.fail"] as const)(
    "reports a failed %s with its original error",
    async (stage) => {
      const { find, instrumentation } = recordOperations();
      const failure = new Error("private failure");
      const settled: PromiseWithResolvers<void> = Promise.withResolvers();

      const { scheduler, mockCollection } = await runJob(
        { instrumentation },
        () => {
          if (stage !== "result.complete") {
            throw failure;
          }
        },
        stage === "validation"
          ? {
              schema: {
                "~standard": {
                  version: 1,
                  vendor: "test",
                  validate: () => {
                    throw failure;
                  },
                },
              },
            }
          : undefined,
      );

      if (stage === "result.complete" || stage === "result.fail") {
        mockCollection.findOneAndUpdate.mockRejectedValueOnce(failure);
      }

      if (stage !== "result.fail") {
        mockCollection.findOneAndUpdate.mockResolvedValueOnce(
          JobFactoryHelpers.failed({ name: NAME }),
        );
      }

      scheduler.on("job:fail", () => {
        settled.resolve();
      });
      scheduler.on("scheduler:error", () => {
        settled.resolve();
      });
      scheduler.start();
      await settled.promise;
      await scheduler.dispose();
      expect(find(stage)?.result).toMatchObject({ outcome: "failure", error: failure });
      expect(find("execution")?.result).toMatchObject({ outcome: "failure" });
      expect(find(stage)?.parent).toBe(stage === "result.fail" ? "dispatch" : "execution");
      expect(find("worker") === undefined).toBe(stage === "validation");
    },
  );

  it.each<{ error: unknown; outcome: string }>([
    { error: new DOMException("Stopped", "AbortError"), outcome: "interrupted" },
    { error: { name: "AbortError" }, outcome: "interrupted" },
    {
      error: runInNewContext('Object.assign(new Error("Stopped"), { name: "AbortError" })'),
      outcome: "interrupted",
    },
    { error: new DOMException("Too slow", "TimeoutError"), outcome: "failure" },
  ])("reports a worker that throws $error.name as $outcome", async ({ error, outcome }) => {
    const { find, instrumentation } = recordOperations();

    const { scheduler } = await runJob({ instrumentation }, () => {
      // oxlint-disable-next-line typescript/only-throw-error -- A worker can throw any value.
      throw error;
    });

    scheduler.start();
    await vi.waitFor(() => {
      expect(find("worker")?.result).toMatchObject({ outcome, error });
    });
    await scheduler.dispose();
  });

  it("runs a job once when the observer repeats the operation while it starts", async () => {
    const handled: PromiseWithResolvers<void> = Promise.withResolvers();

    const handler = vi.fn<JobHandler>(() => {
      handled.resolve();
    });

    let repeat: (() => void) | undefined;

    const instrumentation: MonqueInstrumentation = {
      start: (operation) => ({
        run: (body) => {
          if (operation === "execution") {
            repeat = body;
          }

          body();
        },
        end: ignore,
      }),
    };

    const { scheduler } = await runJob({ instrumentation }, handler);
    scheduler.on("job:start", () => {
      repeat?.();
    });
    scheduler.start();
    await handled.promise;
    await scheduler.dispose();
    expect(handler).toHaveBeenCalledOnce();
  });

  it("measures each operation with the monotonic time of the clock", async () => {
    const { find, instrumentation } = recordOperations();
    const { clock, advance } = createManualClock(Date.UTC(2030, 0, 1));
    const started = Promise.withResolvers<string>();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();

    const { scheduler } = await runJob(
      { clock, instrumentation },
      async () => {
        advance(20);
        started.resolve("worker");
        await release.promise;
      },
      {
        schema: {
          "~standard": {
            version: 1,
            vendor: "test",
            validate: (value) => {
              advance(10);

              return { value };
            },
          },
        },
      },
    );

    scheduler.start();
    await started.promise;
    advance(5);
    release.resolve();
    await scheduler.dispose();
    expect(
      (["claim.acquire", "validation", "worker", "execution"] as const).map(
        (operation) => find(operation)?.result?.durationMs,
      ),
    ).toStrictEqual([0, 10, 25, 35]);
  });

  it.each(faultyObservers)(
    "keeps results and errors when the observer $fault",
    async ({ start: observe }) => {
      const start = vi.fn<Observer>(observe);
      const instrumentation: MonqueInstrumentation = { start };
      const { scheduler, mockCollection } = makeScheduler({ instrumentation });
      await scheduler.initialize();
      await expect(scheduler.enqueue(NAME, {})).resolves.toHaveProperty("name", NAME);

      const failure = new Error("transaction aborted");
      const session = fromPartial<ClientSession>({ inTransaction: () => true });
      mockCollection.insertOne.mockRejectedValueOnce(failure);
      await expect(scheduler.enqueue(NAME, {}, { session })).rejects.toBe(failure);
      await scheduler.dispose();
      expect(mockCollection.insertOne).toHaveBeenCalledTimes(2);
      expect(start).toHaveBeenCalledWith("intake.enqueue", { background: false });
    },
  );
});
