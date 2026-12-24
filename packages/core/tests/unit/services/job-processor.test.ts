import { fromPartial } from "@total-typescript/shoehorn";
import { ReadConcern } from "mongodb";
import type { Document, Filter } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobProcessor } from "@/scheduler/services/job-processor.js";
import type { WorkerRegistration } from "@/scheduler/services/worker-admission.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { anyMatcher, objectContainingMatcher } from "@tests/setup/matchers.js";
import { nativeAsyncMock } from "@tests/setup/native-async-mock.js";

type Handler = WorkerRegistration["handler"];

const updateResult = (matchedCount: number) => ({
  matchedCount,
  acknowledged: true,
  modifiedCount: matchedCount,
  upsertedCount: 0,
  upsertedId: null,
});

const readsPrimary = (options: Document | undefined) =>
  options?.["readPreference"] === "primary" && ReadConcern.fromOptions(options)?.level === "local";

/** A value that arrives when the test says so, and a signal that somebody waits for it. */
const createReply = <T = void>() => {
  const requested: PromiseWithResolvers<void> = Promise.withResolvers();
  const reply = Promise.withResolvers<T>();

  return {
    requested: requested.promise,
    resolve: reply.resolve,
    reject: reply.reject,
    read: async () => {
      requested.resolve();

      return await reply.promise;
    },
  };
};

describe(JobProcessor, () => {
  let ctx: ReturnType<typeof createMockContext>;

  let processor: JobProcessor;
  let run: AbortController;

  const register = (names: readonly string[], handler: Handler = () => {}, concurrency = 1) => {
    for (const name of names) {
      ctx.admission.register(name, handler, { concurrency });
    }
  };

  /** Poll for these names, or for all names. */
  const poll = async (...names: string[]) => {
    await processor.poll(names.length > 0 ? new Set(names) : undefined, run.signal);
  };

  const discovers = (toArray: () => Promise<Document[]>) => {
    ctx.mockCollection.aggregate.mockReturnValue(fromPartial({ toArray }));
  };

  /** The names of all claims, in the order in which the processor sent them. */
  const claimedNames = () =>
    ctx.mockCollection.findOneAndUpdate.mock.calls
      .map(([filter]: [Filter<Document>, ...unknown[]]) => filter)
      .filter(({ status }) => status === JobStatus.PENDING)
      .map(({ name }) => String(name));

  /** Run one job until its slot is free again. The database answers the result with `stored`. */
  const runJob = async (job: PersistedJob, stored: PersistedJob | null) => {
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job).mockResolvedValueOnce(stored);
    await poll(job.name);
    await processor.captureDrain().ended;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    ctx = createMockContext();
    processor = new JobProcessor(ctx);
    run = new AbortController();
    ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
    discovers(
      nativeAsyncMock(() =>
        [...ctx.admission.workers.keys()].map((name) => ({ _id: name, nextRunAt: new Date(0) })),
      ),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("poll", () => {
    it.each([
      {
        state: "every worker is paused",
        prepare: () => {
          ctx.admission.pause();
        },
      },
      {
        state: "every worker is full",
        prepare: () => {
          ctx.admission.beginExecution("work", JobFactoryHelpers.processing());
        },
      },
      {
        state: "its run is closed",
        prepare: () => {
          run.abort();
        },
      },
    ])("reads nothing while $state", async ({ prepare }) => {
      register(["work"]);
      prepare();
      await poll();
      expect(ctx.mockCollection.options).not.toHaveBeenCalled();
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it("aborts the read of a closed run and then polls for the next run", async () => {
      register(["email", "sms"]);
      const read = createReply<never[]>();
      ctx.mockCollection.aggregate.mockReturnValueOnce(fromPartial({ toArray: read.read }));
      const polling = poll();
      await read.requested;
      await poll("email");
      run.abort();
      expect(ctx.mockCollection.aggregate.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      run = new AbortController();
      await poll("sms");
      expect(claimedNames()).toStrictEqual([]);
      read.reject(new Error("The read was aborted"));
      await polling;
      expect(claimedNames()).toStrictEqual(["email", "sms"]);
      expect(ctx.emitHistory).toStrictEqual([]);
    });

    it("doubles the number of claims while each claim finds a job", async () => {
      const handler = createReply();
      register(["email"], handler.read, 8);
      const openClaims: number[] = [];
      let open = 0;
      ctx.mockCollection.findOneAndUpdate.mockImplementation(async () => {
        open += 1;
        openClaims.push(open);
        await Promise.resolve();
        open -= 1;

        return JobFactoryHelpers.processing({ name: "email" });
      });
      await poll("email");
      expect(openClaims).toStrictEqual([1, 1, 2, 1, 2, 3, 4, 1]);
      ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
      handler.resolve();
      await processor.captureDrain().ended;
    });

    it("stops after a claim that finds no job, also with free slots", async () => {
      register(["work"], () => {}, 100);
      await poll();
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
    });

    it("claims no more jobs than instanceConcurrency allows, for all names together", async () => {
      ctx.options.instanceConcurrency = 2;
      const handler = createReply();
      register(["first", "second"], handler.read, 5);
      ctx.mockCollection.findOneAndUpdate
        .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: "first" }))
        .mockResolvedValueOnce(null)
        .mockResolvedValue(JobFactoryHelpers.processing({ name: "second" }));
      await poll();
      expect(claimedNames()).toStrictEqual(["first", "first", "second"]);
      await poll();
      expect(claimedNames()).toHaveLength(3);
      ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
      handler.resolve();
      await processor.captureDrain().ended;
    });

    it("does not look for the next job after its worker is paused", async () => {
      register(["email"]);
      const claim = createReply<null>();
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);
      const polling = poll("email");
      await claim.requested;
      ctx.admission.pause("email");
      claim.resolve(null);
      await polling;
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
      expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
    });

    it("does not claim again after a job:start listener pauses the worker", async () => {
      register(["work"], () => {}, 5);
      ctx.emit.mockImplementation((event) => {
        if (event === "job:start") {
          ctx.admission.pause("work");
        }

        return true;
      });
      await runJob(JobFactoryHelpers.processing({ name: "work" }), null);
      expect(claimedNames()).toStrictEqual(["work"]);
    });

    it("waits for every claim when a listener throws", async () => {
      const handler = createReply();
      register(["email"], handler.read, 3);
      const claim = createReply<null>();
      const failure = new Error("listener failed");
      ctx.mockCollection.findOneAndUpdate
        .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: "email" }))
        .mockRejectedValueOnce(new Error("claim failed"))
        .mockImplementationOnce(claim.read);
      ctx.emit.mockImplementation((event) => {
        if (event === "job:error") {
          throw failure;
        }

        return true;
      });
      const ended = vi.fn<() => void>();
      const polling = poll("email").finally(ended);
      await vi.advanceTimersByTimeAsync(0);
      expect(ended).not.toHaveBeenCalled();
      claim.resolve(null);
      await expect(polling).rejects.toBe(failure);
      handler.resolve();
      await processor.captureDrain().ended;
    });

    it("releases a claim that arrives after its run closed, and then polls for the next run", async () => {
      const handler = vi.fn<Handler>();
      register(["email", "sms"], handler);
      const claim = createReply<PersistedJob>();
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);
      const polling = poll("email");
      await claim.requested;
      run.abort();
      run = new AbortController();
      await poll("sms");
      expect(ctx.mockCollection.updateOne).not.toHaveBeenCalled();
      claim.resolve(JobFactoryHelpers.processing({ name: "email", claimId: "late" }));
      await polling;
      expect(ctx.mockCollection.updateOne).toHaveBeenCalledExactlyOnceWith(
        objectContainingMatcher({
          status: JobStatus.PROCESSING,
          claimId: "late",
          claimedBy: ctx.instanceId,
        }),
        objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
      );
      expect(claimedNames()).toStrictEqual(["email", "sms"]);
      expect(handler).not.toHaveBeenCalled();
      expect(ctx.admission.activeClaimIds()).toStrictEqual([]);
    });

    it.each([
      { state: "stopped", running: false, reports: false },
      { state: "restarted", running: true, reports: true },
    ])("reports a failed release of a closed run if it is $state", async ({ running, reports }) => {
      ctx.isRunning.mockReturnValue(running);
      register(["email"]);
      const claim = createReply<PersistedJob>();
      const job = JobFactoryHelpers.processing({ name: "email" });
      const error = new Error("Database closed");
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);
      ctx.mockCollection.updateOne.mockRejectedValueOnce(error);
      const polling = poll("email");
      await claim.requested;
      run.abort();
      claim.resolve(job);
      await polling;
      expect(ctx.mockCollection.updateOne).toHaveBeenCalledOnce();
      expect(ctx.emitHistory).toStrictEqual(
        reports ? [{ event: "job:error", payload: { error, job } }] : [],
      );
    });

    it("skips a late claim that another scheduler recovered, without an error", async () => {
      const handler = vi.fn<Handler>();
      register(["email"], handler);
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(async () => {
        await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);

        return JobFactoryHelpers.processing({ name: "email" });
      });
      ctx.mockCollection.updateMany.mockImplementationOnce(async () => {
        await vi.advanceTimersByTimeAsync(ctx.options.leaseDuration);

        return updateResult(0);
      });
      await poll("email");
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
      expect(handler).not.toHaveBeenCalled();
      expect(ctx.emitHistory).toStrictEqual([]);
    });

    it("reports a failed claim and does not look for the next job", async () => {
      register(["work"]);
      const error = new Error("Write unavailable");
      ctx.mockCollection.findOneAndUpdate.mockRejectedValue(error);
      await poll("work");
      expect(ctx.emitHistory).toStrictEqual([{ event: "job:error", payload: { error } }]);
      expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
      expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
    });

    it("claims nothing if its worker is paused while it looks for due jobs", async () => {
      register(["work"]);
      const read = createReply<Document[]>();
      discovers(read.read);
      const polling = poll();
      await read.requested;
      ctx.admission.pause();
      read.resolve([{ _id: "work", nextRunAt: new Date(0) }]);
      await polling;
      expect(claimedNames()).toStrictEqual([]);
    });
  });

  describe("discovery", () => {
    it("reads an idle collection once, and claims nothing", async () => {
      register(Array.from({ length: 100 }, (_, index) => `worker-${index}`));
      discovers(async () => await Promise.resolve([]));
      await poll();
      expect(ctx.mockCollection.aggregate).toHaveBeenCalledOnce();
      expect(claimedNames()).toStrictEqual([]);
    });

    it("schedules a wakeup for a job that is not due yet", async () => {
      register(["work"]);
      const nextRunAt = new Date(Date.now() + 5000);
      discovers(async () => await Promise.resolve([{ _id: "work", nextRunAt }]));
      await poll();
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("work", nextRunAt);
      expect(claimedNames()).toStrictEqual([]);
    });

    it.each([{}, { collation: { locale: "simple" } }])(
      "claims a notified name without a read if names compare as binary: %o",
      async (options) => {
        register(["work", "unrelated"]);
        ctx.mockCollection.options.mockResolvedValue(options);
        await poll("work");
        await poll("work");
        expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
        expect(ctx.mockCollection.options).toHaveBeenCalledOnce();
        expect(claimedNames()).toStrictEqual(["work", "work"]);
      },
    );

    it.each([
      { state: "the collection has a collation", unavailable: false },
      { state: "the collation is unknown", unavailable: true },
    ])("tries every name if $state", async ({ unavailable }) => {
      register(["email", "unrelated"]);
      const error = new Error("Collection metadata access denied");
      ctx.mockCollection.options.mockResolvedValue({ collation: { locale: "en", strength: 2 } });

      if (unavailable) {
        ctx.mockCollection.options.mockRejectedValue(error);
      }

      await poll();
      await poll("EMAIL");
      expect(claimedNames()).toStrictEqual(["email", "unrelated", "email", "unrelated"]);
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      expect(ctx.mockCollection.options).toHaveBeenCalledOnce();
      expect(ctx.emitHistory).toStrictEqual(
        unavailable ? [{ event: "job:error", payload: { error } }] : [],
      );
    });

    it("uses a free worker whose name is equal under the collation if the notified one is full", async () => {
      register(["EMAIL", "email"]);
      ctx.admission.beginExecution("EMAIL", JobFactoryHelpers.processing({ name: "EMAIL" }));
      ctx.mockCollection.options.mockResolvedValue({ collation: { locale: "en", strength: 2 } });
      await poll("EMAIL");
      expect(claimedNames()).toStrictEqual(["email"]);
    });

    it.each([
      { poll: "full", names: [], claims: 0 },
      { poll: "targeted", names: ["work"], claims: 1 },
    ])(
      "reads the primary, so a $poll poll does not see jobs that are claimed",
      async ({ names, claims }) => {
        register(["work"]);
        const staleJob = { _id: "work", nextRunAt: new Date(0) };

        ctx.mockCollection.aggregate.mockImplementation((_pipeline, options) =>
          fromPartial({
            toArray: async () => await Promise.resolve(readsPrimary(options) ? [] : [staleJob]),
          }),
        );
        ctx.mockCollection.findOne.mockImplementation(
          async (_filter, options) =>
            await Promise.resolve(readsPrimary(options) ? null : staleJob),
        );
        await poll(...names);
        expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
        expect(claimedNames()).toHaveLength(claims);
      },
    );

    it("reports a failed read, and then tries every name", async () => {
      register(["work"]);
      const error = new Error("Read unavailable");
      discovers(async () => await Promise.reject(error));
      await poll();
      expect(ctx.emitHistory).toStrictEqual([{ event: "job:error", payload: { error } }]);
      expect(claimedNames()).toStrictEqual(["work"]);
    });
  });

  describe("a poll during another poll", () => {
    const names = ["first", "second", "unrelated"];

    /** Poll for the first name, and make the other polls while its claim is on the way. */
    const overlap = async (...requests: string[][]) => {
      register(names);
      const claim = createReply<null>();
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);
      const polling = poll("first");
      await claim.requested;

      for (const request of requests) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- The order of the polls is part of the case.
        await poll(...request);
      }

      expect(claimedNames()).toStrictEqual(["first"]);
      claim.resolve(null);
      await polling;
    };

    it.each([
      { waiting: "one name", requests: [["second"]], claims: ["second"] },
      { waiting: "all names", requests: [[], ["second"]], claims: names },
      {
        waiting: "too many names",
        requests: [["second", ...Array.from({ length: 1024 }, (_, index) => `other-${index}`)]],
        claims: names,
      },
    ])("waits, and then looks at $waiting", async ({ requests, claims }) => {
      await overlap(...requests);
      expect(claimedNames()).toStrictEqual(["first", ...claims]);
    });

    it("does not widen the poll after it", async () => {
      await overlap([]);
      ctx.mockCollection.findOneAndUpdate.mockClear();
      await poll("second");
      expect(claimedNames()).toStrictEqual(["second"]);
    });
  });

  describe("execution", () => {
    it("drains only the jobs that run when it is captured", async () => {
      const first = JobFactoryHelpers.processing({ name: "work", claimId: "first" });
      const second = JobFactoryHelpers.processing({ name: "work", claimId: "second" });
      const handlers = { first: createReply(), second: createReply() };
      register(
        ["work"],
        async ({ claimId }) => {
          await handlers[claimId === "first" ? "first" : "second"].read();
        },
        2,
      );
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(first);
      await poll("work");
      const drain = processor.captureDrain();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(second);
      await poll("work");
      const later = processor.captureDrain();
      expect(drain.incompleteJobs()).toStrictEqual([first]);
      expect(later.incompleteJobs()).toStrictEqual([first, second]);
      handlers.first.resolve();
      await drain.ended;
      expect({
        incomplete: drain.incompleteJobs(),
        later: later.incompleteJobs(),
        slots: ctx.admission.availableSlots("work"),
      }).toStrictEqual({ incomplete: [], later: [second], slots: 1 });
      handlers.second.resolve();
      await later.ended;
      expect({
        incomplete: later.incompleteJobs(),
        slots: ctx.admission.availableSlots("work"),
      }).toStrictEqual({ incomplete: [], slots: 2 });
    });

    it.each([-60_000, 0, 60_000])(
      "measures the validation and the handler, but not the write, if the wall clock moves by %i ms",
      async (shift) => {
        const job = JobFactoryHelpers.processing();
        const completed = JobFactoryHelpers.completed({ _id: job._id });
        const validation = createReply<{ value: unknown }>();
        const handler = createReply();
        const write = createReply<PersistedJob>();
        ctx.admission.register(job.name, handler.read, {
          concurrency: 1,
          schema: { "~standard": { version: 1, vendor: "test", validate: validation.read } },
        });
        ctx.mockCollection.findOneAndUpdate
          .mockResolvedValueOnce(job)
          .mockImplementationOnce(write.read);
        await poll(job.name);
        const { ended } = processor.captureDrain();
        await validation.requested;
        await vi.advanceTimersByTimeAsync(50);
        validation.resolve({ value: job.data });
        await handler.requested;
        vi.setSystemTime(Date.now() + shift);
        await vi.advanceTimersByTimeAsync(125);
        handler.resolve();
        await write.requested;
        await vi.advanceTimersByTimeAsync(200);
        expect(ctx.emitHistory).toStrictEqual([{ event: "job:start", payload: job }]);
        write.resolve(completed);
        await ended;
        expect(ctx.emitHistory).toStrictEqual([
          { event: "job:start", payload: job },
          { event: "job:complete", payload: { job: completed, duration: 175 } },
        ]);
      },
    );

    it.each([
      { outcome: "retry", status: JobStatus.PENDING, thrown: new Error("Fail"), willRetry: true },
      { outcome: "end", status: JobStatus.FAILED, thrown: new Error("Fail"), willRetry: false },
      { outcome: "end", status: JobStatus.FAILED, thrown: "no Error", willRetry: false },
    ])(
      "reports the $outcome of a job whose handler threw $thrown",
      async ({ status, thrown, willRetry }) => {
        const job = JobFactoryHelpers.processing();
        const failed = { ...job, status, failCount: 1 };
        register([job.name], vi.fn<Handler>().mockRejectedValue(thrown));
        await runJob(job, failed);
        expect(ctx.emitHistory).toStrictEqual([
          { event: "job:start", payload: job },
          {
            event: "job:fail",
            payload: {
              willRetry,
              job: failed,
              error: thrown instanceof Error ? thrown : new Error(thrown),
            },
          },
        ]);
      },
    );

    it.each(["complete", "fail"])(
      "reports no result if the job cannot %s because its claim is lost",
      async (result) => {
        const job = JobFactoryHelpers.processing();
        register([job.name], () => {
          if (result === "fail") {
            throw new Error("Fail");
          }
        });
        await runJob(job, null);
        expect(ctx.emitHistory).toStrictEqual([{ event: "job:start", payload: job }]);
        expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledTimes(2);
        expect(ctx.notifyPendingJob.mock.calls).toStrictEqual([[job.name]]);
      },
    );

    it.each([
      { result: "completed", outcome: "next run of a recurring job", status: "pending" },
      { result: "failed", outcome: "retry of a failed job", status: "pending" },
      { result: "completed", outcome: "end of a completed job", status: "completed" },
      { result: "failed", outcome: "end of a failed job", status: "failed" },
    ] as const)(
      "schedules a wakeup only for a pending job: $outcome",
      async ({ result, status }) => {
        const job = JobFactoryHelpers.processing();
        const nextRunAt = new Date(Date.now() + 5000);
        register([job.name], () => {
          if (result === "failed") {
            throw new Error("Handler failed");
          }
        });
        await runJob(job, { ...job, status, nextRunAt });
        expect(ctx.notifyPendingJob.mock.calls).toStrictEqual(
          status === "pending" ? [[job.name, nextRunAt], [job.name]] : [[job.name]],
        );
      },
    );

    it("retries a job whose job:start listener throws, and frees the only slot", async () => {
      ctx.options.instanceConcurrency = 1;
      const handler = vi.fn<Handler>();
      const job = JobFactoryHelpers.processing();
      const next = JobFactoryHelpers.processing();
      register([job.name], handler);
      ctx.emit.mockImplementationOnce(() => {
        throw new Error("Metrics listener failed");
      });
      await runJob(job, { ...job, status: JobStatus.PENDING });
      expect(handler).not.toHaveBeenCalled();
      await runJob(next, JobFactoryHelpers.completed({ _id: next._id }));
      expect(handler).toHaveBeenCalledExactlyOnceWith(next, { signal: anyMatcher(AbortSignal) });
      expect(ctx.admission.availableSlots(job.name)).toBe(1);
    });
  });
});
