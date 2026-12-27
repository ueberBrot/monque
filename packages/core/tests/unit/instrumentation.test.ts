import { describe, expect, it, vi } from "vite-plus/test";

import type { JobHandler } from "@/jobs";
import { defineJob } from "@/scheduler/define-job.js";
import type { MonqueInstrumentation, MonqueOperation } from "@/scheduler/types.js";
import { fakeCursor, JobFactoryHelpers, makeScheduler } from "@tests/factories";
import { recordOperations } from "@tests/setup/telemetry.js";

const NAME = "email";

/** A scheduler that finds one job and calls this handler. */
const makeSchedulerWithJob = async (
  instrumentation: MonqueInstrumentation,
  handler: JobHandler,
  definition = defineJob<unknown>(NAME),
) => {
  const { scheduler, mockCollection } = makeScheduler(instrumentation);
  const due = [{ worker: NAME, nextRunAt: new Date(0) }];
  mockCollection.aggregate.mockReturnValueOnce(fakeCursor(due)).mockReturnValue(fakeCursor([]));
  mockCollection.findOneAndUpdate
    .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: NAME }))
    .mockResolvedValue(null);
  await scheduler.initialize();
  scheduler.register(definition, handler, { concurrency: 1 });

  return scheduler;
};

describe("instrumentation", () => {
  it("relates the operations of a job, and starts background work outside of its caller", async () => {
    const { find, instrumentation, surrounding } = recordOperations();
    const order: (string | undefined)[] = [];
    const handled = Promise.withResolvers<string | undefined>();

    const scheduler = await makeSchedulerWithJob(
      instrumentation,
      async () => {
        order.push(surrounding.getStore());
        await Promise.resolve();
        handled.resolve(surrounding.getStore());
      },
      defineJob(NAME, {
        schema: { "~standard": { version: 1, vendor: "test", validate: (value) => ({ value }) } },
      }),
    );

    await surrounding.run("request", async () => {
      await scheduler.enqueue(NAME, {});
      await scheduler.start();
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

  it("reports the error of a worker for the worker and the execution", async () => {
    const { find, instrumentation } = recordOperations();
    const error = new Error("private failure");

    const scheduler = await makeSchedulerWithJob(instrumentation, () => {
      throw error;
    });

    await scheduler.start();
    await vi.waitFor(() => {
      expect(find("result.fail")).toMatchObject({ parent: "dispatch" });
    });
    await scheduler.dispose();

    const resultOf = (operation: MonqueOperation) => {
      const { parent, result } = find(operation) ?? {};

      return { parent, outcome: result?.outcome, error: result?.error };
    };

    expect(resultOf("worker")).toStrictEqual({ parent: "execution", outcome: "failure", error });
    expect(resultOf("execution")).toStrictEqual({ parent: "dispatch", outcome: "failure", error });
  });

  it("reports recovery as background work", async () => {
    const { find, instrumentation, surrounding } = recordOperations();
    const error = new Error("database unavailable");
    const { scheduler, mockCollection } = makeScheduler(instrumentation);
    mockCollection.updateMany.mockRejectedValue(error);
    await surrounding.run("request", async () => {
      await expect(scheduler.initialize()).rejects.toThrow("database unavailable");
    });
    expect(find("recovery")).toMatchObject({
      background: true,
      result: { outcome: "failure", error },
    });
  });
});
