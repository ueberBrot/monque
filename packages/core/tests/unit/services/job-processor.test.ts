import { fromPartial } from "@total-typescript/shoehorn";
import { ReadConcern } from "mongodb";
import type { Document, Filter } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobProcessor } from "@/scheduler/services/job-processor.js";
import type { WorkerRegistration } from "@/scheduler/services/worker-admission.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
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

/** Let the claims and jobs run until they wait for a timer or a reply of the test. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
};

const createJob = (data: string) => JobFactoryHelpers.processing({ data, name: "work" });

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

  /** The names of all claims for one job, in the order in which the processor sent them. */
  const claimedNames = () =>
    ctx.mockCollection.findOneAndUpdate.mock.calls
      .map(([filter]: [Filter<Document>, ...unknown[]]) => filter)
      .filter(({ status }) => status === JobStatus.PENDING)
      .map(({ name }) => String(name));

  /** Answer the next claims for one job. After two in a row, a claim takes all free slots. */
  const claimsOne = (...jobs: PersistedJob[]) => {
    ctx.mockCollection.findOneAndUpdate.mockImplementation(
      async ({ status }: Filter<Document>) =>
        await Promise.resolve(status === JobStatus.PENDING ? (jobs.shift() ?? null) : null),
    );
  };

  /** Answer the next claim for more than one job. */
  const claimsMany = (jobs: PersistedJob[]) => {
    ctx.mockCollection.find
      .mockReturnValueOnce(
        fromPartial({
          toArray: async () => await Promise.resolve(jobs.map(({ _id }) => ({ _id, size: 100 }))),
        }),
      )
      .mockReturnValueOnce(fromPartial({ toArray: async () => await Promise.resolve(jobs) }));
    ctx.mockCollection.updateMany.mockResolvedValueOnce(updateResult(jobs.length));
  };

  /** Run one job until its slot is free again. The database answers the result with `stored`. */
  const runJob = async (job: PersistedJob, stored: PersistedJob | null) => {
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job).mockResolvedValueOnce(stored);
    await poll(job.name);
    await settle();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    ctx = createMockContext();
    processor = new JobProcessor(ctx, { open: 10, single: 1, many: 100 });
    run = new AbortController();
    ctx.mockCollection.findOneAndUpdate.mockResolvedValue(null);
    ctx.mockCollection.findOne.mockResolvedValue(null);
    ctx.mockCollection.find.mockReturnValue(
      fromPartial({ toArray: async () => await Promise.resolve([]) }),
    );
    discovers(
      nativeAsyncMock(() =>
        [...ctx.admission.workers.keys()].map((name) => ({ worker: name, nextRunAt: new Date(0) })),
      ),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe("discovery", () => {
    it("does not read for paused workers", async () => {
      register(["work"]);
      ctx.admission.pause();
      await poll();
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
      expect(claimedNames()).toStrictEqual([]);
    });

    it("claims nothing if its worker is paused while it looks for due jobs", async () => {
      register(["work"]);
      const read = createReply<Document[]>();
      discovers(read.read);
      const polling = poll();
      await read.requested;
      ctx.admission.pause();
      read.resolve([{ worker: "work", nextRunAt: new Date(0) }]);
      await polling;
      expect(claimedNames()).toStrictEqual([]);
    });

    it("aborts the read of a closed run, and reads once more for all polls that arrived", async () => {
      register(["email", "sms"]);
      const read = createReply<never[]>();
      ctx.mockCollection.aggregate.mockReturnValueOnce(fromPartial({ toArray: read.read }));
      const polling = poll();
      await read.requested;
      run.abort();
      expect(ctx.mockCollection.aggregate.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      run = new AbortController();
      await poll();
      await poll();
      expect(claimedNames()).toStrictEqual([]);
      read.reject(new Error("The read was aborted"));
      await polling;
      expect(ctx.mockCollection.aggregate).toHaveBeenCalledTimes(2);
      expect(claimedNames()).toStrictEqual(["email", "sms"]);
      expect(ctx.emitHistory).toStrictEqual([]);
    });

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
      discovers(async () => await Promise.resolve([{ worker: "work", nextRunAt }]));
      await poll();
      expect(ctx.notifyObservedJob).toHaveBeenCalledExactlyOnceWith("work", nextRunAt);
      expect(claimedNames()).toStrictEqual([]);
    });

    it.each([{}, { collation: { locale: "simple" } }])(
      "claims a notified name without a read if names compare as binary: %o",
      async (options) => {
        register(["work", "unrelated"]);
        ctx.mockCollection.options.mockResolvedValue(options);
        await poll("work");
        await settle();
        await poll("work");
        expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
        expect(ctx.mockCollection.options).toHaveBeenCalledOnce();
        expect(claimedNames()).toStrictEqual(["work", "work"]);
      },
    );

    it.each([
      { state: "the collection has a collation", unavailable: false },
      { state: "the collation is unknown", unavailable: true },
    ])("shares the reads for notified names if $state", async ({ unavailable }) => {
      register(["email", "unrelated"]);
      const error = new Error("Collection metadata access denied");
      ctx.mockCollection.options.mockResolvedValue({ collation: { locale: "en", strength: 2 } });

      if (unavailable) {
        ctx.mockCollection.options.mockRejectedValue(error);
      }

      const read = createReply<Document[]>();
      discovers(read.read);
      const polls = [poll("EMAIL"), poll("EMAIL"), poll("EMAIL")];
      read.resolve([{ worker: "email", nextRunAt: new Date(0) }]);
      await Promise.all(polls);
      expect(claimedNames()).toStrictEqual(["email"]);
      expect(ctx.mockCollection.aggregate.mock.calls.length).toBeLessThan(3);
      expect(ctx.mockCollection.options).toHaveBeenCalledOnce();
      expect(ctx.emitHistory).toStrictEqual(
        unavailable ? [{ event: "scheduler:error", payload: { error } }] : [],
      );
    });

    it("claims for later polls although a listener throws when the collation is unknown", async () => {
      register(["work"]);
      const error = new Error("Listener failed");
      ctx.mockCollection.options.mockRejectedValue(new Error("Access denied"));
      ctx.emit.mockImplementationOnce(() => {
        throw error;
      });
      await expect(poll("work")).rejects.toThrow(error);
      await poll("work");
      expect(claimedNames()).toStrictEqual(["work"]);
    });

    it("reports a failed read, and then tries every name", async () => {
      register(["work"]);
      const error = new Error("Read unavailable");
      discovers(async () => await Promise.reject(error));
      await poll();
      expect(ctx.emitHistory).toStrictEqual([{ event: "scheduler:error", payload: { error } }]);
      expect(claimedNames()).toStrictEqual(["work"]);
    });
  });

  describe("claims", () => {
    it("reads the primary, so it does not see jobs that are claimed", async () => {
      const handler = createReply();
      register(["work"], handler.read, 5);
      const stale = { ...JobFactoryHelpers.pending({ name: "work" }), nextRunAt: new Date(0) };
      ctx.mockCollection.aggregate.mockImplementation((_pipeline, options) =>
        fromPartial({
          toArray: async () =>
            await Promise.resolve(
              readsPrimary(options) ? [{ worker: "work", nextRunAt: stale.nextRunAt }] : [],
            ),
        }),
      );
      ctx.mockCollection.find.mockImplementation((_filter, options) =>
        fromPartial({
          toArray: async () => await Promise.resolve(readsPrimary(options) ? [] : [stale]),
        }),
      );
      ctx.mockCollection.findOne.mockImplementation(
        async (_filter, options) => await Promise.resolve(readsPrimary(options) ? null : stale),
      );
      claimsOne(
        JobFactoryHelpers.processing({ name: "work" }),
        JobFactoryHelpers.processing({ name: "work" }),
      );
      await poll();
      await settle();
      expect(ctx.mockCollection.find).toHaveBeenCalledOnce();
      expect(ctx.mockCollection.updateMany).not.toHaveBeenCalled();
      expect(ctx.notifyObservedJob).not.toHaveBeenCalled();
      handler.resolve();
      await settle();
    });

    it("schedules a wakeup for the next job once no other job is due", async () => {
      register(["work"]);
      const nextRunAt = new Date(Date.now() + 5000);
      ctx.mockCollection.findOne.mockResolvedValue({ nextRunAt });
      await poll("work");
      await settle();
      expect(ctx.notifyObservedJob).toHaveBeenCalledExactlyOnceWith("work", nextRunAt);
    });

    it("lets the names share the slots of an instance with a limit", async () => {
      ctx.options.instanceConcurrency = 10;
      const handler = createReply();
      register(["first", "second"], handler.read, 10);
      claimsOne(
        ...["first", "second", "first", "second"].map((name) =>
          JobFactoryHelpers.processing({ name }),
        ),
      );
      const claim = createReply<never[]>();
      ctx.mockCollection.find.mockReturnValue(fromPartial({ toArray: claim.read }));
      await poll();
      await settle();
      expect(
        ctx.mockCollection.find.mock.calls.map(([filter, options]) => ({
          name: String(filter?.["name"]),
          limit: options?.limit,
        })),
      ).toStrictEqual([
        { name: "first", limit: 3 },
        { name: "second", limit: 2 },
      ]);
      claim.resolve([]);
      handler.resolve();
      await settle();
    });

    it("gives a worker all its slots if those of the instance are enough for every name", async () => {
      ctx.options.instanceConcurrency = 100;
      const handler = createReply();
      register(["first", "second"], handler.read, 10);
      claimsOne(
        ...["first", "second", "first", "second"].map((name) =>
          JobFactoryHelpers.processing({ name }),
        ),
      );
      await poll();
      await settle();
      expect(ctx.mockCollection.find.mock.calls.map(([, options]) => options?.limit)).toStrictEqual(
        [8, 8],
      );
      handler.resolve();
      await settle();
    });

    it("shares the slots of an instance only among names that can take a job", async () => {
      ctx.options.instanceConcurrency = 10;
      const handler = createReply();
      const claim = createReply<null>();
      register(["full"]);
      register(["work"], handler.read, 10);
      const jobs = [createJob("first"), createJob("second")];
      ctx.mockCollection.findOneAndUpdate.mockImplementation(async ({ name }: Filter<Document>) =>
        name === "full" ? await claim.read() : (jobs.shift() ?? null),
      );
      await poll();
      await settle();
      expect(ctx.mockCollection.find.mock.calls[0]?.[1]?.limit).toBe(7);
      claim.resolve(null);
      handler.resolve();
      await settle();
    });

    it.each([
      { names: 100, options: {} },
      { names: 3, options: { instanceConcurrency: 3 } },
    ])("keeps at most 10 claims open, or one per free slot: %o", async ({ names, options }) => {
      Object.assign(ctx.options, options);
      register(Array.from({ length: 100 }, (_, index) => `worker-${index}`));
      const claim = createReply<null>();
      ctx.mockCollection.findOneAndUpdate.mockImplementation(claim.read);
      await poll();
      await claim.requested;
      expect(claimedNames()).toHaveLength(Math.min(names, 10));
      claim.resolve(null);
      await settle();
      expect(claimedNames()).toHaveLength(100);
    });

    it.each(["pauses", "limits"])(
      "gives back the jobs that a job:start listener %s",
      async (change) => {
        const handler = vi.fn<Handler>();
        register(["work"], handler, 5);

        const last = createJob("fourth");
        claimsOne(createJob("first"), createJob("second"));
        claimsMany([createJob("third"), last]);
        ctx.emit.mockImplementation((event) => {
          if (event === "job:start" && handler.mock.calls.length === 2) {
            if (change === "pauses") {
              ctx.admission.pause("work");
            } else {
              ctx.admission.register("work", handler, { replace: true, concurrency: 1 });
            }
          }

          return true;
        });
        await poll("work");
        await settle();
        expect(handler.mock.calls.map(([{ data }]) => data)).toStrictEqual([
          "first",
          "second",
          "third",
        ]);
        expect(ctx.mockCollection.updateMany).toHaveBeenLastCalledWith(
          objectContainingMatcher({ claimId: { $in: [last.claimId] } }),
          objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
        );
        expect(ctx.admission.activeClaimIds()).toStrictEqual([]);
      },
    );

    it("starts no other job of a claim after a handler paused the worker", async () => {
      const last = createJob("fourth");

      const handler = vi.fn<Handler>(({ data }) => {
        if (data === "third") {
          ctx.admission.pause("work");
        }
      });

      register(["work"], handler, 5);
      claimsOne(createJob("first"), createJob("second"));
      claimsMany([createJob("third"), last]);
      await poll("work");
      await settle();
      expect(handler).toHaveBeenCalledTimes(3);
      expect(ctx.mockCollection.updateMany).toHaveBeenLastCalledWith(
        objectContainingMatcher({ claimId: { $in: [last.claimId] } }),
        objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
      );
    });

    it("claims at most 100 jobs at once, whatever the concurrency is", async () => {
      register(["work"], () => {}, Number.MAX_SAFE_INTEGER);
      claimsOne(createJob("first"), createJob("second"));
      await poll("work");
      await settle();
      expect(ctx.mockCollection.find.mock.calls[0]?.[1]?.limit).toBe(100);
      expect(ctx.emitHistory.filter(({ event }) => event === "scheduler:error")).toStrictEqual([]);
    });

    it("drains a claim that instrumentation sees before its response", async () => {
      register(["work"]);
      const claim = createReply<null>();
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);
      const drained = vi.fn<() => void>();
      processor = new JobProcessor({
        ...ctx,
        observe: async (operation, perform) => {
          const result = perform();

          if (operation === "dispatch") {
            void processor.captureDrain().ended.finally(drained);
          }

          return await result;
        },
      });
      await poll("work");
      await settle();
      expect(drained).not.toHaveBeenCalled();
      claim.resolve(null);
      await settle();
      expect(drained).toHaveBeenCalledOnce();
    });

    it("sends no more claims once instrumentation of one stops the scheduler", async () => {
      register(["work"], () => {}, 5);
      claimsOne(createJob("first"), createJob("second"));
      let sent = 0;
      processor = new JobProcessor({
        ...ctx,
        observe: async (operation, perform) => {
          sent += operation === "dispatch" ? 1 : 0;

          if (sent === 3) {
            run.abort();
          }

          return await perform();
        },
      });
      await poll("work");
      await settle();
      expect(sent).toBe(3);
    });

    it("runs a job with the worker that replaced the one it was claimed for", async () => {
      const handler = vi.fn<Handler>();
      const replacement = vi.fn<Handler>();
      register(["work"], handler);
      const claim = createReply<PersistedJob>();
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);
      await poll("work");
      await claim.requested;
      ctx.admission.register("work", replacement, { replace: true });
      claim.resolve(JobFactoryHelpers.processing({ name: "work" }));
      await settle();
      expect(handler).not.toHaveBeenCalled();
      expect(replacement).toHaveBeenCalledOnce();
    });

    it.each([false, true])(
      "starts a job that arrives after a stop only after a restart: %s",
      async (restarted) => {
        const handler = vi.fn<Handler>();
        register(["email"], handler);
        const claim = createReply<PersistedJob>();
        const job = JobFactoryHelpers.processing({ name: "email" });
        ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);
        await poll("email");
        await claim.requested;
        run.abort();

        if (restarted) {
          run = new AbortController();
          await poll();
        }

        claim.resolve(job);
        await settle();
        expect(handler).toHaveBeenCalledTimes(restarted ? 1 : 0);
        expect(ctx.mockCollection.updateMany.mock.calls).toStrictEqual(
          restarted
            ? []
            : [
                [
                  {
                    status: JobStatus.PROCESSING,
                    claimId: { $in: [job.claimId] },
                    claimedBy: ctx.instanceId,
                  },
                  objectContainingMatcher({
                    $set: objectContainingMatcher({ status: JobStatus.PENDING }),
                  }),
                ],
              ],
        );
        expect(ctx.admission.activeClaimIds()).toStrictEqual([]);
      },
    );

    it.each([
      { failures: 1, running: true, reported: false },
      { failures: 2, running: true, reported: true },
      { failures: 2, running: false, reported: false },
    ])("repeats a failed release once: %o", async ({ failures, running, reported }) => {
      ctx.isRunning.mockReturnValue(running);
      register(["email"]);
      const claim = createReply<PersistedJob>();
      const job = JobFactoryHelpers.processing({ name: "email" });
      const error = new Error("Database closed");
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(claim.read);

      for (let failure = 0; failure < failures; failure += 1) {
        ctx.mockCollection.updateMany.mockRejectedValueOnce(error);
      }

      await poll("email");
      await claim.requested;
      ctx.admission.pause();
      claim.resolve(job);
      await settle();
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(2);
      expect(ctx.emitHistory).toStrictEqual(
        reported ? [{ event: "scheduler:error", payload: { error, job } }] : [],
      );
    });

    it("starts only those jobs of a late claim that no other scheduler recovered", async () => {
      const handler = vi.fn<Handler>();
      register(["work"], handler, 3);
      const kept = createJob("kept");
      const claimed = [kept, createJob("recovered")];
      const selected = claimed.map(({ _id }) => ({ _id, size: 100 }));
      claimsOne(createJob("first"), createJob("second"));

      for (const answer of [selected, claimed, [kept]]) {
        ctx.mockCollection.find.mockReturnValueOnce(
          fromPartial({ toArray: async () => await Promise.resolve(answer) }),
        );
      }

      const claim = createReply<ReturnType<typeof updateResult>>();
      ctx.mockCollection.updateMany
        .mockImplementationOnce(claim.read)
        .mockResolvedValueOnce(updateResult(1));
      await poll("work");
      await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
      claim.resolve(updateResult(2));
      await settle();
      expect(handler.mock.calls.map(([{ data }]) => data)).toStrictEqual([
        "first",
        "second",
        "kept",
      ]);
      expect(ctx.emitHistory.filter(({ event }) => event === "scheduler:error")).toStrictEqual([]);
    });

    it("gives back a claim whose response got lost, and wakes up again after the poll interval", async () => {
      register(["work"]);
      const error = new Error("Connection closed");
      ctx.mockCollection.findOneAndUpdate.mockRejectedValueOnce(error);
      await poll("work");
      await settle();
      expect(ctx.emitHistory).toStrictEqual([{ event: "scheduler:error", payload: { error } }]);
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledExactlyOnceWith(
        {
          status: JobStatus.PROCESSING,
          claimId: { $in: [anyMatcher(String)] },
          claimedBy: ctx.instanceId,
        },
        objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
      );
      expect(claimedNames()).toStrictEqual(["work"]);
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith(
        "work",
        new Date(Date.now() + ctx.options.pollInterval),
      );
    });
  });

  describe("execution", () => {
    it("drains only the jobs that run when it is captured", async () => {
      const first = createJob("first");
      const second = createJob("second");
      const handlers = { first: createReply(), second: createReply() };
      register(
        ["work"],
        async ({ data }) => {
          await handlers[data === "first" ? "first" : "second"].read();
        },
        2,
      );
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(first);
      await poll("work");
      await settle();
      const drain = processor.captureDrain();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(second);
      await poll("work");
      await settle();
      const later = processor.captureDrain();
      expect(drain.incompleteJobs()).toStrictEqual([first]);
      expect(later.incompleteJobs()).toStrictEqual([first, second]);
      handlers.first.resolve();
      await drain.ended;
      await settle();
      expect({
        incomplete: drain.incompleteJobs(),
        later: later.incompleteJobs(),
        slots: ctx.admission.freeSlots("work"),
      }).toStrictEqual({ incomplete: [], later: [second], slots: 1 });
      handlers.second.resolve();
      await later.ended;
      expect({
        incomplete: later.incompleteJobs(),
        slots: ctx.admission.freeSlots("work"),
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
        await validation.requested;
        const { ended } = processor.captureDrain();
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

    it.each([false, true])(
      "uses no attempt if it cannot renew a late claim before the handler (listener throws: %s)",
      async (listenerThrows) => {
        const handler = vi.fn<Handler>();
        const validation = createReply<{ value: unknown }>();
        const failure = new Error("Connection closed");
        const job = createJob("late");
        const interrupted: string[] = [];
        const reported: Error[] = [];
        ctx.admission.register(job.name, handler, {
          schema: { "~standard": { version: 1, vendor: "test", validate: validation.read } },
        });
        claimsOne(job);
        ctx.mockCollection.updateMany.mockRejectedValueOnce(failure);
        ctx.emit.mockImplementation((event, payload) => {
          if (event === "scheduler:error" && payload && "error" in payload) {
            reported.push(payload.error);
          }

          if (listenerThrows && event === "scheduler:error" && reported.length === 1) {
            throw new Error("Listener failed");
          }

          return true;
        });
        processor = new JobProcessor({
          ...ctx,
          observe: async (operation, perform) => {
            try {
              return await perform();
            } catch (error) {
              if (error instanceof Error && error.name === "AbortError") {
                interrupted.push(operation);
              }

              throw error;
            }
          },
        });
        await poll(job.name);
        await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);
        validation.resolve({ value: job.data });
        await settle();
        expect(ctx.mockCollection.updateMany).toHaveBeenLastCalledWith(
          objectContainingMatcher({ claimId: { $in: [job.claimId] } }),
          objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
        );
        expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalledWith(
          objectContainingMatcher({ status: JobStatus.PROCESSING }),
          anyMatcher(Object),
          anyMatcher(Object),
        );
        expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith(
          job.name,
          new Date(Date.now() + ctx.options.pollInterval),
        );
        expect(reported.filter((error) => error === failure)).toHaveLength(1);
        expect({
          interrupted,
          runs: handler.mock.calls.length,
          claims: ctx.admission.activeClaimIds(),
        }).toStrictEqual({ interrupted: ["worker", "execution"], runs: 0, claims: [] });
      },
    );

    it("checks its lease again if the event loop was blocked after the renewal", async () => {
      const { heartbeatInterval, leaseDuration } = ctx.options;
      const handler = vi.fn<Handler>();
      const job = createJob("late");
      let now = 0;
      let blockedFor = 0;
      register([job.name], handler);
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job);
      ctx.mockCollection.updateMany
        .mockImplementationOnce(async () => {
          blockedFor = leaseDuration;

          return await Promise.resolve(updateResult(1));
        })
        .mockResolvedValueOnce(updateResult(0));
      ctx.emit.mockImplementationOnce(() => {
        now += heartbeatInterval;

        return true;
      });
      processor = new JobProcessor({
        ...ctx,
        clock: {
          ...ctx.clock,
          // The processor reads the time once after the renewal, and then something blocks.
          monotonicNow: () => {
            const time = now;
            now += blockedFor;
            blockedFor = 0;

            return time;
          },
        },
      });
      await poll(job.name);
      await settle();
      // Two renewals and the release.
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(3);
      expect(handler).not.toHaveBeenCalled();
    });

    it("uses no attempt if the scheduler is disposed during the renewal of a late claim", async () => {
      const handler = vi.fn<Handler>();
      const job = createJob("late");
      const renewal = createReply<ReturnType<typeof updateResult>>();
      const time = createManualClock(0);
      register([job.name], handler);
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(job);
      ctx.mockCollection.updateMany.mockImplementationOnce(renewal.read);
      ctx.emit.mockImplementationOnce(() => {
        time.advance(ctx.options.heartbeatInterval);

        return true;
      });
      processor = new JobProcessor({ ...ctx, clock: time.clock });
      await poll(job.name);
      await renewal.requested;
      processor.abortRunning();
      renewal.resolve(updateResult(1));
      await settle();
      expect(handler).not.toHaveBeenCalled();
      expect(ctx.mockCollection.updateMany).toHaveBeenLastCalledWith(
        objectContainingMatcher({ claimId: { $in: [job.claimId] } }),
        objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
      );
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalledWith(
        objectContainingMatcher({ status: JobStatus.PROCESSING }),
        anyMatcher(Object),
        anyMatcher(Object),
      );
      expect(ctx.emit).toHaveBeenCalledExactlyOnceWith("job:start", job);
    });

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
        expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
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
          status === "pending" ? [[job.name, nextRunAt]] : [],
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
      expect(ctx.admission.freeSlots(job.name)).toBe(1);
    });
  });
});
