import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import type { FindCursor, Filter, Document, Collection } from "mongodb";
import { ReadConcern } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobProcessor } from "@/scheduler/services/job-processor.js";
import type { WorkerRegistration } from "@/workers";
import { createMockContext, createWorker, JobFactory, JobFactoryHelpers } from "@tests/factories";
import { anyMatcher, objectContainingMatcher } from "@tests/setup/matchers.js";
import type { MockFunction } from "@tests/setup/mock-function.js";
import { nativeAsyncMock } from "@tests/setup/native-async-mock.js";

const claimName = (filter: Filter<Document>): string => String(filter["name"]);

describe(JobProcessor, () => {
  let ctx: ReturnType<typeof createMockContext>;

  let processor: JobProcessor;
  let run: AbortController;

  /** Poll for these names, or for all names. */
  const poll = async (...names: string[]) => {
    await processor.poll(names.length > 0 ? new Set(names) : undefined, run.signal);
  };

  const observeJobCompletion = async (count = 1) => {
    const finished: PromiseWithResolvers<void> = Promise.withResolvers();
    let remaining = count;
    vi.mocked(ctx.notifyJobFinished).mockImplementation(() => {
      remaining -= 1;

      if (remaining === 0) {
        finished.resolve();
      }
    });
    await finished.promise;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    ctx = createMockContext();
    processor = new JobProcessor(ctx);
    run = new AbortController();
    // Discovery may race another instance's claims; acquisition fixtures remain authoritative.
    vi.mocked(ctx.mockCollection.aggregate).mockImplementation(() =>
      fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>({
        close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        toArray: nativeAsyncMock<FindCursor["toArray"]>(() =>
          [...ctx.workers.keys()].map((name) => ({ _id: name, nextRunAt: new Date(0) })),
        ),
      }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });
  describe("poll", () => {
    it("aborts the read of a closed run and then polls for the next run", async () => {
      ctx.admission.register("email", () => {});
      ctx.admission.register("sms", () => {});
      const discovering: PromiseWithResolvers<void> = Promise.withResolvers();
      const result = Promise.withResolvers<never[]>();
      ctx.mockCollection.aggregate.mockReturnValueOnce(
        fromPartial({
          toArray: async () => {
            discovering.resolve();

            return await result.promise;
          },
        }),
      );
      const polling = poll();
      await discovering.promise;
      await poll("email");
      run.abort();
      expect(ctx.mockCollection.aggregate.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      run = new AbortController();
      await poll("sms");
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
      result.reject(new Error("The read was aborted"));
      await polling;
      expect(
        ctx.mockCollection.findOneAndUpdate.mock.calls.map(([filter]) => claimName(filter)),
      ).toStrictEqual(["email", "sms"]);
      expect(ctx.emitHistory).toStrictEqual([]);
    });

    it("reads nothing while every worker is paused", async () => {
      ctx.admission.register("email", () => {});
      ctx.admission.pause();
      await poll();
      expect(ctx.mockCollection.aggregate).not.toHaveBeenCalled();
    });

    it("doubles the number of claims while each claim finds a job", async () => {
      const handler: PromiseWithResolvers<void> = Promise.withResolvers();
      ctx.admission.register(
        "email",
        async () => {
          await handler.promise;
        },
        { concurrency: 8 },
      );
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

    it("does not look for the next job after its worker is paused", async () => {
      ctx.admission.register("email", () => {});
      const claim = Promise.withResolvers<null>();
      ctx.mockCollection.findOneAndUpdate.mockReturnValueOnce(claim.promise);
      const polling = poll("email");
      await vi.advanceTimersByTimeAsync(0);
      ctx.admission.pause("email");
      claim.resolve(null);
      await polling;
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
      expect(ctx.mockCollection.findOne).not.toHaveBeenCalled();
    });

    it("waits for every claim when a listener throws", async () => {
      const handler: PromiseWithResolvers<void> = Promise.withResolvers();
      ctx.admission.register(
        "email",
        async () => {
          await handler.promise;
        },
        { concurrency: 3 },
      );
      const claim = Promise.withResolvers<null>();
      const failure = new Error("listener failed");
      ctx.mockCollection.findOneAndUpdate
        .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: "email" }))
        .mockRejectedValueOnce(new Error("claim failed"))
        .mockReturnValueOnce(claim.promise);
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

    it("releases a claim that arrives after its run closed", async () => {
      const handler = vi.fn<WorkerRegistration["handler"]>();
      ctx.admission.register("email", handler);
      const acquiring: PromiseWithResolvers<void> = Promise.withResolvers();
      const claim = Promise.withResolvers<PersistedJob>();
      const job = JobFactoryHelpers.processing({ name: "email", claimId: "late" });
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(async () => {
        acquiring.resolve();

        return await claim.promise;
      });
      const polling = poll("email");
      await acquiring.promise;
      run.abort();
      expect(ctx.mockCollection.updateOne).not.toHaveBeenCalled();
      claim.resolve(job);
      await polling;
      expect(ctx.mockCollection.updateOne).toHaveBeenCalledExactlyOnceWith(
        objectContainingMatcher({ claimId: "late", claimedBy: ctx.instanceId }),
        objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
      );
      expect({
        executions: handler.mock.calls.length,
        active: ctx.admission.activeClaimIds(),
      }).toStrictEqual({ executions: 0, active: [] });
    });

    it.each([
      { state: "stopped", running: false, events: [] },
      { state: "restarted", running: true, events: ["job:error"] },
    ])("reports a failed release of a closed run if it is $state", async ({ running, events }) => {
      ctx.isRunning.mockReturnValue(running);
      ctx.admission.register("email", () => {});
      const claim = Promise.withResolvers<PersistedJob>();
      ctx.mockCollection.findOneAndUpdate.mockReturnValueOnce(claim.promise);
      ctx.mockCollection.updateOne.mockRejectedValueOnce(new Error("Database closed"));
      const polling = poll("email");
      await vi.advanceTimersByTimeAsync(0);
      run.abort();
      claim.resolve(JobFactoryHelpers.processing({ name: "email" }));
      await polling;
      expect(ctx.mockCollection.updateOne).toHaveBeenCalledOnce();
      expect(ctx.emitHistory.map(({ event }) => event)).toStrictEqual(events);
    });

    it("skips a late claim that another scheduler recovered, without an error", async () => {
      const handler = vi.fn<() => void>();
      ctx.admission.register("email", handler);
      ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(async () => {
        await vi.advanceTimersByTimeAsync(ctx.options.heartbeatInterval);

        return JobFactoryHelpers.processing({ name: "email" });
      });
      ctx.mockCollection.updateMany.mockImplementationOnce(async () => {
        await vi.advanceTimersByTimeAsync(ctx.options.leaseDuration);

        return {
          acknowledged: true,
          matchedCount: 0,
          modifiedCount: 0,
          upsertedCount: 0,
          upsertedId: null,
        };
      });
      await poll("email");
      expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
      expect(handler).not.toHaveBeenCalled();
      expect(ctx.emitHistory).toStrictEqual([]);
    });

    it("releases an obsolete in-flight Claim and runs the current repoll", async () => {
      const handler = vi.fn<WorkerRegistration["handler"]>();
      ctx.admission.register("email", handler);
      ctx.admission.register("sms", handler);
      const claimed = JobFactoryHelpers.processing({ name: "email", claimId: "obsolete" });
      const acquiring: PromiseWithResolvers<void> = Promise.withResolvers();
      const acquisition = Promise.withResolvers<PersistedJob>();
      ctx.mockCollection.findOneAndUpdate
        .mockImplementationOnce(async () => {
          acquiring.resolve();

          return await acquisition.promise;
        })
        .mockResolvedValue(null);

      const polling = poll("email");

      await acquiring.promise;
      run.abort();
      run = new AbortController();

      await poll("sms");
      acquisition.resolve(claimed);
      await polling;
      expect(handler).not.toHaveBeenCalled();
      expect(
        ctx.mockCollection.findOneAndUpdate.mock.calls
          .filter(([filter]) => filter["status"] === JobStatus.PENDING)
          .map(([filter]) => claimName(filter)),
      ).toStrictEqual(["email", "sms"]);
      expect(ctx.mockCollection.updateOne).toHaveBeenCalledExactlyOnceWith(
        objectContainingMatcher({
          status: JobStatus.PROCESSING,
          claimedBy: ctx.instanceId,
          claimId: "obsolete",
        }),
        objectContainingMatcher({ $set: objectContainingMatcher({ status: JobStatus.PENDING }) }),
      );
    });

    it("does not claim after its run closes while discovery is awaiting MongoDB", async () => {
      ctx.registerWorker("email", createWorker());
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const pending = Promise.withResolvers<{ _id: string; nextRunAt: Date }[]>();
      vi.mocked(ctx.mockCollection.aggregate).mockReturnValueOnce(
        fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
          toArray: async () => {
            started.resolve();

            return await pending.promise;
          },
        }),
      );
      const polling = poll();
      await started.promise;
      run.abort();
      pending.resolve([{ _id: "email", nextRunAt: new Date(0) }]);
      await polling;
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    });
    it("discovers an idle collection once without probing every registered name", async () => {
      for (let i = 0; i < 100; i += 1) {
        ctx.registerWorker(`worker-${i}`, createWorker());
      }

      vi.mocked(ctx.mockCollection.aggregate).mockReturnValue(
        fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
          toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockResolvedValue([]),
        }),
      );
      await poll();
      expect({
        mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
        mockCollectionFindOneAndUpdateMockCallsLength:
          ctx.mockCollection.findOneAndUpdate.mock.calls.length,
      }).toStrictEqual({
        mockCollectionAggregateMockCallsLength: 1,
        mockCollectionFindOneAndUpdateMockCallsLength: 0,
      });
    });
    it("arms persisted future deadlines without trying to claim them early", async () => {
      ctx.registerWorker("work", createWorker());
      const runAt = new Date(Date.now() + 5000);
      vi.mocked(ctx.mockCollection.aggregate).mockReturnValue(
        fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
          toArray: vi
            .fn<MockFunction<FindCursor["toArray"]>>()
            .mockResolvedValue([{ _id: "work", nextRunAt: runAt }]),
        }),
      );
      await poll();
      expect(ctx.notifyPendingJob).toHaveBeenCalledExactlyOnceWith("work", runAt);
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    });
    it.each([undefined, "simple"])(
      "keeps binary notifications targeted without a preliminary discovery read, locale: %s",
      async (locale) => {
        for (const name of ["work", "unrelated"]) {
          ctx.registerWorker(name, createWorker());
        }

        vi.mocked(ctx.mockCollection.options).mockResolvedValue(
          locale !== undefined && locale !== "" ? { collation: { locale } } : {},
        );
        const claim = vi.mocked(ctx.mockCollection.findOneAndUpdate).mockResolvedValue(null);
        await poll("work");
        await poll("work");
        expect({
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          mockCollectionOptionsMockCallsLength: ctx.mockCollection.options.mock.calls.length,
          claimMockCallsMapFilterFilterName: claim.mock.calls.map(([filter]) => claimName(filter)),
        }).toStrictEqual({
          mockCollectionAggregateMockCallsLength: 0,
          mockCollectionOptionsMockCallsLength: 1,
          claimMockCallsMapFilterFilterName: ["work", "work"],
        });
      },
    );
    it.each([false, true])(
      "does not retry jobs already claimed on the primary, targeted poll: %s",
      async (targeted) => {
        ctx.registerWorker("work", createWorker());
        const staleJob = { _id: "work", nextRunAt: new Date(0) };
        vi.mocked(ctx.mockCollection.aggregate).mockImplementation((_pipeline, options) =>
          fromAny<ReturnType<typeof ctx.mockCollection.aggregate>, unknown>({
            close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
            toArray: nativeAsyncMock<FindCursor["toArray"]>(() =>
              options?.readPreference === "primary" &&
              ReadConcern.fromOptions(options)?.level === "local"
                ? []
                : [staleJob],
            ),
          }),
        );
        vi.mocked(ctx.mockCollection.findOneAndUpdate).mockResolvedValue(null);
        vi.mocked(ctx.mockCollection.findOne).mockImplementation(
          nativeAsyncMock<Collection["findOne"]>((_filter, options) =>
            options?.readPreference === "primary" &&
            ReadConcern.fromOptions(options)?.level === "local"
              ? null
              : staleJob,
          ),
        );
        await poll(...(targeted ? ["work"] : []));
        expect({
          notifyPendingJobMockCallsLength: ctx.notifyPendingJob.mock.calls.length,
          mockCollectionFindOneAndUpdateMockCallsLength:
            ctx.mockCollection.findOneAndUpdate.mock.calls.length,
        }).toStrictEqual({
          notifyPendingJobMockCallsLength: 0,
          mockCollectionFindOneAndUpdateMockCallsLength: targeted ? 1 : 0,
        });
      },
    );
    it("does not turn failed claims into immediate retry notifications", async () => {
      ctx.registerWorker("work", createWorker());
      vi.mocked(ctx.mockCollection.findOneAndUpdate).mockRejectedValue(
        new Error("Write unavailable"),
      );
      vi.mocked(ctx.mockCollection.findOne).mockResolvedValue({
        _id: "work",
        nextRunAt: new Date(0),
      });
      await poll("work");
      expect(ctx.notifyPendingJob).not.toHaveBeenCalled();
    });
    it("falls back to atomic claims when discovery fails", async () => {
      ctx.registerWorker("work", createWorker());
      const error = new Error("Read unavailable");
      vi.mocked(ctx.mockCollection.aggregate).mockReturnValue(
        fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
          toArray: vi.fn<MockFunction<FindCursor["toArray"]>>().mockRejectedValue(error),
        }),
      );
      vi.mocked(ctx.mockCollection.findOneAndUpdate).mockResolvedValue(null);
      await poll();
      expect(ctx.emit).toHaveBeenCalledWith("job:error", { error });
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
    });
    it.each(["collation", "metadata unavailable"])(
      "keeps atomic discovery when indexed discovery is unsafe: %s",
      async (reason) => {
        ctx.registerWorker("work", createWorker());
        const metadata = vi.mocked(ctx.mockCollection.options);

        if (reason === "collation") {
          metadata.mockResolvedValue({ collation: { locale: "en", strength: 2 } });
        } else {
          metadata.mockRejectedValue(new Error("Collection metadata access denied"));
        }

        vi.mocked(ctx.mockCollection.findOneAndUpdate).mockResolvedValue(null);
        await poll();
        await poll();
        expect({
          metadataMockCallsLength: metadata.mock.calls.length,
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          mockCollectionFindOneAndUpdateMockCallsLength:
            ctx.mockCollection.findOneAndUpdate.mock.calls.length,
          emitHistoryFilterEventEventJobErrorLength: ctx.emitHistory.filter(
            ({ event }) => event === "job:error",
          ).length,
        }).toStrictEqual({
          metadataMockCallsLength: 1,
          mockCollectionAggregateMockCallsLength: 0,
          mockCollectionFindOneAndUpdateMockCallsLength: 2,
          emitHistoryFilterEventEventJobErrorLength: reason === "collation" ? 0 : 1,
        });
      },
    );
    it.each(["collation", "metadata unavailable"])(
      "discovers registered names from case-variant notifications with %s",
      async (reason) => {
        for (const name of ["email", "unrelated"]) {
          ctx.registerWorker(name, createWorker());
        }

        const metadata = vi.mocked(ctx.mockCollection.options);

        if (reason === "collation") {
          metadata.mockResolvedValue({ collation: { locale: "en", strength: 2 } });
        } else {
          metadata.mockRejectedValue(new Error("Collection metadata access denied"));
        }

        const claim = vi.mocked(ctx.mockCollection.findOneAndUpdate).mockResolvedValue(null);
        await poll("EMAIL");
        await poll("EMAIL");
        expect({
          claimMockCallsMapFilterFilterName: claim.mock.calls.map(([filter]) => claimName(filter)),
          mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
          metadataMockCallsLength: metadata.mock.calls.length,
          emitHistoryFilterEventEventJobErrorLength: ctx.emitHistory.filter(
            ({ event }) => event === "job:error",
          ).length,
        }).toStrictEqual({
          claimMockCallsMapFilterFilterName: ["email", "unrelated", "email", "unrelated"],
          mockCollectionAggregateMockCallsLength: 0,
          metadataMockCallsLength: 1,
          emitHistoryFilterEventEventJobErrorLength: reason === "collation" ? 0 : 1,
        });
      },
    );
    it("uses an available collation-equivalent worker when the notified worker is full", async () => {
      const job = JobFactoryHelpers.processing({ name: "EMAIL" });
      ctx.registerWorker(
        "EMAIL",
        createWorker({ activeJobs: new Map([[job._id.toHexString(), job]]) }),
      );
      ctx.registerWorker("email", createWorker());
      vi.mocked(ctx.mockCollection.options).mockResolvedValue({
        collation: { locale: "en", strength: 2 },
      });
      const claim = vi.mocked(ctx.mockCollection.findOneAndUpdate).mockResolvedValue(null);
      await poll("EMAIL");
      expect(claim.mock.calls.map(([filter]) => claimName(filter))).toStrictEqual(["email"]);
    });
    it.each(["stop", "pause"])("does not claim after %s during discovery", async (action) => {
      ctx.registerWorker("work", createWorker());

      const discovery = Promise.withResolvers<
        {
          _id: string;
          nextRunAt: Date;
        }[]
      >();

      const discovering: PromiseWithResolvers<void> = Promise.withResolvers();
      vi.mocked(ctx.mockCollection.aggregate).mockReturnValue(
        fromPartial<ReturnType<typeof ctx.mockCollection.aggregate>>({
          close: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
          toArray: vi.fn<MockFunction<FindCursor["toArray"]>>(async () => {
            discovering.resolve();

            return await discovery.promise;
          }),
        }),
      );
      const polling = poll();
      await discovering.promise;

      if (action === "stop") {
        run.abort();
      } else {
        ctx.admission.pause();
      }

      discovery.resolve([{ _id: "work", nextRunAt: new Date(0) }]);
      await polling;
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    });
    it.each([false, true])(
      "does not invoke a handler if paused during acquisition (release fails: %s)",
      async (releaseFails) => {
        const releaseError = new Error("Release failed");
        const acquisition = Promise.withResolvers<PersistedJob | null>();
        const acquiring: PromiseWithResolvers<void> = Promise.withResolvers();
        const claimed = JobFactoryHelpers.processing({ name: "work" });

        const handler = vi
          .fn<MockFunction<WorkerRegistration["handler"]>>()
          .mockResolvedValue(undefined);

        ctx.registerWorker("work", createWorker({ handler }));

        const claim = ctx.mockCollection.findOneAndUpdate.mockImplementationOnce(async () => {
          acquiring.resolve();

          return await acquisition.promise;
        });

        const release = ctx.mockCollection.updateOne;

        if (releaseFails) {
          release.mockRejectedValue(releaseError);
        }

        const polling = poll();
        await acquiring.promise;
        expect(vi.mocked(claim).mock.calls.length).toBeGreaterThan(0);
        ctx.admission.pause();
        acquisition.resolve(claimed);
        await polling;
        expect(handler).not.toHaveBeenCalled();
        expect(release).toHaveBeenCalledOnce();
        expect(ctx.emitHistory).toStrictEqual(
          releaseFails
            ? [{ event: "job:error", payload: { error: releaseError, job: claimed } }]
            : [],
        );
      },
    );
    it("continues processing after a job:start listener throws with one global slot", async () => {
      ctx.options.instanceConcurrency = 1;
      const first = JobFactoryHelpers.processing({ name: "test-job" });
      const next = JobFactoryHelpers.processing({ name: "test-job" });

      const handler = vi
        .fn<MockFunction<WorkerRegistration["handler"]>>()
        .mockResolvedValue(undefined);

      const worker = createWorker({ handler });
      ctx.registerWorker("test-job", worker);
      let throwOnStart = true;
      vi.mocked(ctx.emit).mockImplementation((event) => {
        if (event === "job:start" && throwOnStart) {
          throwOnStart = false;
          throw new Error("Metrics listener failed");
        }

        return true;
      });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce(JobFactoryHelpers.pending({ _id: first._id, failCount: 1 }))
        .mockResolvedValueOnce(next)
        .mockResolvedValueOnce(JobFactoryHelpers.completed({ _id: next._id }));
      const firstFinished = observeJobCompletion();
      await poll();
      await firstFinished;
      const nextFinished = observeJobCompletion();
      await poll();
      await nextFinished;
      expect(handler).toHaveBeenCalledExactlyOnceWith(next, {
        signal: anyMatcher(AbortSignal),
      });
      expect({
        workerActiveJobsSize: worker.activeJobs.size,
        notifyJobFinishedMockCallsLength: ctx.notifyJobFinished.mock.calls.length,
      }).toStrictEqual({
        workerActiveJobsSize: 0,
        notifyJobFinishedMockCallsLength: 2,
      });
    });
    it("does not issue another Claim after a synchronous start listener pauses its Worker", async () => {
      ctx.admission.register("work", () => {}, { concurrency: 5 });
      ctx.emit.mockImplementation((event) => {
        if (event === "job:start") {
          ctx.admission.pause("work");
        }

        return true;
      });
      const finished = observeJobCompletion();
      ctx.mockCollection.findOneAndUpdate
        .mockResolvedValueOnce(JobFactoryHelpers.processing({ name: "work" }))
        .mockResolvedValue(null);
      await poll("work");
      await finished;
      expect(
        ctx.mockCollection.findOneAndUpdate.mock.calls.filter(
          ([filter]) => filter["status"] === JobStatus.PENDING,
        ),
      ).toHaveLength(1);
    });

    it("should not poll if scheduler is not running", async () => {
      run.abort();
      await poll();
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
    });
    it("should poll for each registered worker with available capacity", async () => {
      ctx.registerWorker("test-job", createWorker({ concurrency: 2 }));
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValue(null);
      await poll();
      expect(vi.mocked(ctx.mockCollection.findOneAndUpdate).mock.calls.length).toBeGreaterThan(0);
    });
    it("should skip workers at max concurrency", async () => {
      const job = JobFactory.build();
      ctx.registerWorker(
        "test-job",
        createWorker({
          concurrency: 1,
          activeJobs: new Map<string, PersistedJob>([["job-1", job]]),
        }),
      );
      await poll();
      expect({
        mockCollectionFindOneAndUpdateMockCallsLength:
          ctx.mockCollection.findOneAndUpdate.mock.calls.length,
        mockCollectionOptionsMockCallsLength: ctx.mockCollection.options.mock.calls.length,
        mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
      }).toStrictEqual({
        mockCollectionFindOneAndUpdateMockCallsLength: 0,
        mockCollectionOptionsMockCallsLength: 0,
        mockCollectionAggregateMockCallsLength: 0,
      });
    });
    it("should exit early when instanceConcurrency is reached", async () => {
      ctx.options.instanceConcurrency = 2;
      const job1 = JobFactory.build({ name: "worker-1" });
      const job2 = JobFactory.build({ name: "worker-2" });

      const { promise: handlerPromise, resolve: resolveHandlers }: PromiseWithResolvers<void> =
        Promise.withResolvers();

      const handler = async () => {
        await handlerPromise;
      };

      ctx.registerWorker("worker-1", createWorker({ concurrency: 5, handler }));
      ctx.registerWorker("worker-2", createWorker({ concurrency: 5, handler }));
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job1)
        .mockResolvedValueOnce(job2)
        .mockResolvedValue(null);
      const finished = observeJobCompletion(2);
      await poll();

      const callsAfterFirstPoll = fromAny<ReturnType<typeof vi.fn>, unknown>(
        ctx.mockCollection.findOneAndUpdate,
      ).mock.calls.length;

      vi.clearAllMocks();
      // Now the counter is at 2 (= instanceConcurrency), a second poll should not acquire
      await poll();
      expect(ctx.mockCollection.findOneAndUpdate).not.toHaveBeenCalled();
      expect(callsAfterFirstPoll).toBeGreaterThan(0);
      // Clean up dangling promises
      resolveHandlers?.();
      await finished;
    });
    it("should limit job acquisition to available global slots", async () => {
      ctx.options.instanceConcurrency = 3;
      const seedJob = JobFactory.build({ name: "worker-1" });
      const newJob = JobFactory.build({ name: "worker-2" });
      ctx.registerWorker("worker-1", createWorker({ concurrency: 5 }));
      ctx.registerWorker("worker-2", createWorker({ concurrency: 5 }));
      // Seed counter to 1 by acquiring seedJob, then return newJob and null
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(seedJob)
        .mockResolvedValueOnce(newJob)
        .mockResolvedValue(null);
      await poll();
      // With instanceConcurrency 3 and starting at 0, poll acquires up to 3 jobs (seedJob and newJob)
      // Should attempt acquisitions
      expect(vi.mocked(ctx.mockCollection.findOneAndUpdate).mock.calls.length).toBeGreaterThan(0);
    });
    it("should stop acquiring jobs when global limit is reached mid-poll", async () => {
      ctx.options.instanceConcurrency = 2;
      const newJob1 = JobFactory.build({ name: "test-job" });
      const newJob2 = JobFactory.build({ name: "test-job" });
      ctx.registerWorker("test-job", createWorker({ concurrency: 10 }));

      const spy = vi
        .spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(newJob1)
        .mockResolvedValueOnce(newJob2)
        .mockResolvedValue(null);

      await poll();

      // Should acquire exactly 2 jobs (the instanceConcurrency limit).
      // completeJob/failJob also call findOneAndUpdate, so count only acquire calls
      // (filter contains status: 'pending').
      const acquireCalls = spy.mock.calls.filter((args) => args[0]["status"] === JobStatus.PENDING);

      expect(acquireCalls).toHaveLength(2);
    });
    it("should stop claiming after an empty result even with high concurrency", async () => {
      // instanceConcurrency is undefined by default
      expect(ctx.options.instanceConcurrency).toBeUndefined();
      ctx.registerWorker("test-job", createWorker({ concurrency: 100 }));
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockResolvedValue(null);
      await poll();
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledOnce();
    });
    it("fills available slots when jobs are waiting", async () => {
      const jobs = Array.from({ length: 8 }, () => JobFactoryHelpers.processing());

      const { promise: handlerPromise, resolve: finishHandlers }: PromiseWithResolvers<void> =
        Promise.withResolvers();

      const handler = vi.fn<MockFunction<WorkerRegistration["handler"]>>(async () => {
        await handlerPromise;
      });

      const worker = createWorker({ concurrency: 8, handler });
      ctx.registerWorker("test-job", worker);
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate").mockImplementation(
        nativeAsyncMock<Collection["findOneAndUpdate"]>(() => jobs.shift() ?? null),
      );
      const finished = observeJobCompletion(8);
      await poll();
      expect({
        handlerMockCallsLength: handler.mock.calls.length,
        workerActiveJobsSize: worker.activeJobs.size,
      }).toStrictEqual({
        handlerMockCallsLength: 8,
        workerActiveJobsSize: 8,
      });
      finishHandlers?.();
      await finished;
      expect(worker.activeJobs.size).toBe(0);
    });
    it("should re-poll when a poll request arrives while already polling", async () => {
      ctx.registerWorker("test-job", createWorker({ concurrency: 1 }));
      const acquisition = Promise.withResolvers<null>();
      const acquiring: PromiseWithResolvers<void> = Promise.withResolvers();

      const spy = vi
        .spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockImplementationOnce(async () => {
          acquiring.resolve();

          return await acquisition.promise;
        })
        .mockResolvedValue(null);

      // Start first poll (will be held open)
      const polling = poll();
      await acquiring.promise;
      expect(spy).toHaveBeenCalledOnce();

      // While first poll is running, request another poll
      const secondPolling = poll("test-job");

      // The second poll should stay queued until the first poll finishes.
      expect(spy).toHaveBeenCalledOnce();
      // Release the first poll
      acquisition.resolve(null);
      await secondPolling;
      await polling;
      // First poll: 1 call. Re-poll (full): 1 call.
      expect(spy).toHaveBeenCalledTimes(2);
    });
    it.each([false, true])(
      "retains overlapping discovery scope, full requested: %s",
      async (full) => {
        for (const name of ["first", "second", "unrelated"]) {
          ctx.registerWorker(name, createWorker());
        }

        const acquisition = Promise.withResolvers<null>();
        const acquiring: PromiseWithResolvers<void> = Promise.withResolvers();

        const claim = vi
          .mocked(ctx.mockCollection.findOneAndUpdate)
          .mockImplementationOnce(async () => {
            acquiring.resolve();

            return await acquisition.promise;
          })
          .mockResolvedValue(null);

        const polling = poll("first");
        await acquiring.promise;
        expect(claim).toHaveBeenCalledOnce();

        if (full) {
          await poll();
        }

        await poll("second");
        acquisition.resolve(null);
        await polling;
        expect(claim.mock.calls.map(([filter]) => claimName(filter))).toStrictEqual(
          full ? ["first", "first", "second", "unrelated"] : ["first", "second"],
        );
      },
    );
    it("bounds overlapping notifications with full discovery, then restores targeting", async () => {
      for (const name of ["first", "second", "unrelated"]) {
        ctx.registerWorker(name, createWorker());
      }

      const acquisition = Promise.withResolvers<null>();
      const acquiring: PromiseWithResolvers<void> = Promise.withResolvers();

      const claim = vi
        .mocked(ctx.mockCollection.findOneAndUpdate)
        .mockImplementationOnce(async () => {
          acquiring.resolve();

          return await acquisition.promise;
        })
        .mockResolvedValue(null);

      const polling = poll("first");
      await acquiring.promise;
      expect(claim).toHaveBeenCalledOnce();
      await poll("second", ...Array.from({ length: 1024 }, (_, i) => `unregistered-${i}`));
      acquisition.resolve(null);
      await polling;
      expect({
        mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
        claimMockCallsMapFilterFilterName: claim.mock.calls.map(([filter]) => claimName(filter)),
      }).toStrictEqual({
        mockCollectionAggregateMockCallsLength: 1,
        claimMockCallsMapFilterFilterName: ["first", "first", "second", "unrelated"],
      });
      vi.clearAllMocks();
      await poll("second");
      expect({
        mockCollectionAggregateMockCallsLength: ctx.mockCollection.aggregate.mock.calls.length,
        claimMockCallsMapFilterFilterName: claim.mock.calls.map(([filter]) => claimName(filter)),
      }).toStrictEqual({
        mockCollectionAggregateMockCallsLength: 0,
        claimMockCallsMapFilterFilterName: ["second"],
      });
    });
  });
  describe("worker execution through poll", () => {
    it("drains only the jobs that run when it is captured", async () => {
      const first = JobFactoryHelpers.processing({ name: "work", claimId: "first" });
      const second = JobFactoryHelpers.processing({ name: "work", claimId: "second" });

      const releases = new Map<string | undefined, PromiseWithResolvers<void>>([
        ["first", Promise.withResolvers()],
        ["second", Promise.withResolvers()],
      ]);

      ctx.admission.register(
        "work",
        async ({ claimId }) => {
          await releases.get(claimId)?.promise;
        },
        { concurrency: 2 },
      );
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(first).mockResolvedValue(null);
      await poll("work");
      const drain = processor.captureDrain();
      ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(second);
      await poll("work");
      const later = processor.captureDrain();
      expect(drain.incompleteJobs()).toStrictEqual([first]);
      expect(later.incompleteJobs()).toStrictEqual([first, second]);
      releases.get("first")?.resolve();
      await drain.ended;
      expect({
        incomplete: drain.incompleteJobs(),
        later: later.incompleteJobs(),
        slots: ctx.admission.availableSlots("work"),
      }).toStrictEqual({ incomplete: [], later: [second], slots: 1 });
      releases.get("second")?.resolve();
      await later.ended;
      expect({
        incomplete: later.incompleteJobs(),
        slots: ctx.admission.availableSlots("work"),
      }).toStrictEqual({ incomplete: [], slots: 2 });
    });

    it("includes payload validation but excludes persistence from job duration", async () => {
      const job = JobFactoryHelpers.processing();
      const completedJob = { ...job, status: JobStatus.COMPLETED };

      const validation = Promise.withResolvers<{
        value: unknown;
      }>();

      const handler: PromiseWithResolvers<void> = Promise.withResolvers();
      const persistence: PromiseWithResolvers<void> = Promise.withResolvers();
      const validating: PromiseWithResolvers<void> = Promise.withResolvers();
      const handling: PromiseWithResolvers<void> = Promise.withResolvers();
      const persisting: PromiseWithResolvers<void> = Promise.withResolvers();

      const worker = createWorker({
        handler: async () => {
          handling.resolve();
          await handler.promise;
        },
        schema: {
          "~standard": {
            version: 1,
            vendor: "test",
            validate: async () => {
              validating.resolve();

              return await validation.promise;
            },
          },
        },
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockImplementationOnce(async () => {
          persisting.resolve();
          await persistence.promise;

          return completedJob;
        });
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();

      try {
        await poll(job.name);
        await validating.promise;
        await vi.advanceTimersByTimeAsync(50);
        validation.resolve({ value: job.data });
        await handling.promise;
        await vi.advanceTimersByTimeAsync(125);
        handler.resolve();
        await persisting.promise;
        await vi.advanceTimersByTimeAsync(200);
        persistence.resolve();
        await finished;
        expect(ctx.emit).toHaveBeenCalledWith("job:complete", {
          job: completedJob,
          duration: 175,
        });
      } finally {
        validation.resolve({ value: job.data });
        handler.resolve();
        persistence.resolve();
      }
    });
    it.each([-60_000, 0, 60_000])(
      "measures Promise handler elapsed time when wall time shifts by %i ms",
      async (shift) => {
        const job = JobFactoryHelpers.processing();
        const completedJob = JobFactoryHelpers.completed({ _id: job._id });
        const handler: PromiseWithResolvers<void> = Promise.withResolvers();

        const worker = createWorker({
          handler: async () => {
            await handler.promise;
          },
        });

        ctx.mockCollection.findOneAndUpdate
          .mockResolvedValueOnce(job)
          .mockResolvedValueOnce(completedJob);
        ctx.registerWorker(job.name, worker);
        const finished = observeJobCompletion();
        await poll(job.name);
        vi.setSystemTime(Date.now() + shift);
        await vi.advanceTimersByTimeAsync(125);
        expect(worker.activeJobs.size).toBe(1);
        expect(ctx.emitHistory).not.toContainEqual(
          objectContainingMatcher({ event: "job:complete" }),
        );
        handler.resolve();
        await finished;
        expect(worker.activeJobs.size).toBe(0);
        expect(ctx.emit).toHaveBeenCalledWith("job:complete", { job: completedJob, duration: 125 });
      },
    );
    it("should execute handler and emit job:start and job:complete events", async () => {
      const job = JobFactoryHelpers.processing();

      const completedJob = JobFactoryHelpers.completed({
        _id: job._id,
        name: job.name,
        data: job.data,
      });

      const handler = vi
        .fn<MockFunction<WorkerRegistration["handler"]>>()
        .mockResolvedValue(undefined);

      const worker = createWorker({ handler });
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(completedJob);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect(worker.activeJobs.size).toBe(0);
      expect(handler).toHaveBeenCalledWith(job, { signal: anyMatcher(AbortSignal) });
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:start" }));
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:complete" }));
    });
    it("should emit job:complete with the actual DB document, not the stale in-memory job", async () => {
      const job = JobFactoryHelpers.processing();

      const completedJob = JobFactoryHelpers.completed({
        _id: job._id,
        name: job.name,
        data: job.data,
      });

      const worker = createWorker();
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(completedJob);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect(worker.activeJobs.size).toBe(0);
      const completeEvent = ctx.emitHistory.find((e) => e.event === "job:complete");

      const payload = fromAny<
        {
          job: PersistedJob;
          duration: number;
        },
        unknown
      >(completeEvent?.payload);

      expect({
        payloadJobStatus: payload.job.status,
        payloadJob_id: payload.job._id,
      }).toStrictEqual({
        payloadJobStatus: JobStatus.COMPLETED,
        payloadJob_id: job._id,
      });
    });
    it("should call failJob and emit job:fail on handler error", async () => {
      const job = JobFactoryHelpers.processing({ failCount: 0 });

      const failedJob = JobFactoryHelpers.pending({
        _id: job._id,
        name: job.name,
        data: job.data,
        failCount: 1,
        failReason: "Handler failed",
      });

      const worker = createWorker({
        handler: vi
          .fn<MockFunction<WorkerRegistration["handler"]>>()
          .mockRejectedValue(new Error("Handler failed")),
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(failedJob);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect(worker.activeJobs.size).toBe(0);
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:fail" }));
      const failEvent = ctx.emitHistory.find((e) => e.event === "job:fail");
      expect(
        fromAny<
          {
            error: Error;
          },
          unknown
        >(failEvent?.payload)?.error?.message,
      ).toBe("Handler failed");
    });
    it("should coerce non-Error thrown values to Error objects", async () => {
      const job = JobFactoryHelpers.processing({ failCount: 0 });

      const failedJob = JobFactoryHelpers.pending({
        _id: job._id,
        name: job.name,
        data: job.data,
        failCount: 1,
        failReason: "String error message",
      });

      const worker = createWorker({
        handler: vi
          .fn<MockFunction<WorkerRegistration["handler"]>>()
          .mockRejectedValue("String error message"),
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(failedJob);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect(worker.activeJobs.size).toBe(0);
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:fail" }));
      const failEvent = ctx.emitHistory.find((e) => e.event === "job:fail");

      const payload = fromAny<
        {
          error: Error;
        },
        unknown
      >(failEvent?.payload);

      expect(payload.error).toBeInstanceOf(Error);
      expect(payload.error.message).toBe("String error message");
    });
    it("should track job in activeJobs during processing and remove after", async () => {
      const job = JobFactoryHelpers.processing();

      const completedJob = JobFactoryHelpers.completed({
        _id: job._id,
        name: job.name,
        data: job.data,
      });

      const worker = createWorker();
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(completedJob);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect({
        workerActiveJobsSize: worker.activeJobs.size,
        workerActiveJobsSize2: worker.activeJobs.size,
      }).toStrictEqual({
        workerActiveJobsSize: 0,
        workerActiveJobsSize2: 0,
      });
    });
    it("should not emit job:complete when completeJob returns null (race condition)", async () => {
      const job = JobFactoryHelpers.processing();
      const worker = createWorker();
      // completeJob returns null (job was deleted or status changed concurrently)
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(null);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect(worker.activeJobs.size).toBe(0);
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:start" }));
      expect(ctx.emitHistory).not.toContainEqual(
        objectContainingMatcher({ event: "job:complete" }),
      );
      // The claim and the result. The job must not fail afterwards.
      expect(ctx.mockCollection.findOneAndUpdate).toHaveBeenCalledTimes(2);
    });
    it("should not emit job:fail when failJob returns null (race condition)", async () => {
      const job = JobFactoryHelpers.processing({ failCount: 0 });

      const worker = createWorker({
        handler: vi
          .fn<MockFunction<WorkerRegistration["handler"]>>()
          .mockRejectedValue(new Error("Handler failed")),
      });

      // failJob returns null (job was deleted or status changed concurrently)
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(null);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect(worker.activeJobs.size).toBe(0);
      expect(ctx.emitHistory).toContainEqual(objectContainingMatcher({ event: "job:start" }));
      expect(ctx.emitHistory).not.toContainEqual(objectContainingMatcher({ event: "job:fail" }));
    });
    it("should derive willRetry from actual DB status (PENDING = retry, FAILED = no retry)", async () => {
      // Case 1: Job will retry (status reset to PENDING)
      const job1 = JobFactoryHelpers.processing({ failCount: 0 });

      const retriedJob = JobFactoryHelpers.pending({
        _id: job1._id,
        name: job1.name,
        data: job1.data,
        failCount: 1,
      });

      const worker1 = createWorker({
        handler: vi
          .fn<MockFunction<WorkerRegistration["handler"]>>()
          .mockRejectedValue(new Error("Fail")),
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job1)
        .mockResolvedValueOnce(retriedJob);
      ctx.registerWorker(job1.name, worker1);
      const firstFinished = observeJobCompletion();
      await poll(job1.name);
      await firstFinished;
      expect(worker1.activeJobs.size).toBe(0);
      const retryEvent = ctx.emitHistory.find((e) => e.event === "job:fail");
      expect(
        fromAny<
          {
            willRetry: boolean;
          },
          unknown
        >(retryEvent?.payload)?.willRetry,
      ).toBe(true);
      // Reset for case 2
      ctx.emitHistory.length = 0;
      // Case 2: Job permanently failed (status set to FAILED)
      const job2 = JobFactoryHelpers.processing({ failCount: 2 });

      const permanentlyFailedJob = JobFactoryHelpers.failed({
        _id: job2._id,
        name: job2.name,
        data: job2.data,
        failCount: 3,
      });

      const worker2 = createWorker({
        handler: vi
          .fn<MockFunction<WorkerRegistration["handler"]>>()
          .mockRejectedValue(new Error("Fail")),
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job2)
        .mockResolvedValueOnce(permanentlyFailedJob);
      ctx.registerWorker(job2.name, worker2);
      const secondFinished = observeJobCompletion();
      await poll(job2.name);
      await secondFinished;
      expect(worker2.activeJobs.size).toBe(0);
      const failEvent = ctx.emitHistory.find((e) => e.event === "job:fail");
      expect(
        fromAny<
          {
            willRetry: boolean;
          },
          unknown
        >(failEvent?.payload)?.willRetry,
      ).toBe(false);
    });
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
        ctx.mockCollection.findOneAndUpdate
          .mockResolvedValueOnce(job)
          .mockResolvedValueOnce({ ...job, status, nextRunAt });
        ctx.admission.register(job.name, () => {
          if (result === "failed") {
            throw new Error("Handler failed");
          }
        });
        const finished = observeJobCompletion();
        await poll(job.name);
        await finished;
        expect(ctx.notifyPendingJob.mock.calls).toStrictEqual(
          status === "pending" ? [[job.name, nextRunAt]] : [],
        );
      },
    );
    it("should still remove job from activeJobs even when transition returns null", async () => {
      const job = JobFactoryHelpers.processing();
      const worker = createWorker();
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(null);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect({
        workerActiveJobsSize: worker.activeJobs.size,
        workerActiveJobsSize2: worker.activeJobs.size,
      }).toStrictEqual({
        workerActiveJobsSize: 0,
        workerActiveJobsSize2: 0,
      });
    });
    it("should call notifyJobFinished after successful completion", async () => {
      const job = JobFactoryHelpers.processing();

      const completedJob = JobFactoryHelpers.completed({
        _id: job._id,
        name: job.name,
        data: job.data,
      });

      const worker = createWorker();
      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(completedJob);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect({
        workerActiveJobsSize: worker.activeJobs.size,
        notifyJobFinishedMockCallsLength: ctx.notifyJobFinished.mock.calls.length,
      }).toStrictEqual({
        workerActiveJobsSize: 0,
        notifyJobFinishedMockCallsLength: 1,
      });
    });
    it("should call notifyJobFinished after failure", async () => {
      const job = JobFactoryHelpers.processing({ failCount: 0 });

      const failedJob = JobFactoryHelpers.pending({
        _id: job._id,
        name: job.name,
        data: job.data,
        failCount: 1,
        failReason: "Handler failed",
      });

      const worker = createWorker({
        handler: vi
          .fn<MockFunction<WorkerRegistration["handler"]>>()
          .mockRejectedValue(new Error("Handler failed")),
      });

      vi.spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job)
        .mockResolvedValueOnce(failedJob);
      ctx.registerWorker(job.name, worker);
      const finished = observeJobCompletion();
      await poll(job.name);
      await finished;
      expect({
        workerActiveJobsSize: worker.activeJobs.size,
        notifyJobFinishedMockCallsLength: ctx.notifyJobFinished.mock.calls.length,
      }).toStrictEqual({
        workerActiveJobsSize: 0,
        notifyJobFinishedMockCallsLength: 1,
      });
    });
  });
  describe("instance capacity", () => {
    it("caps acquisitions at instanceConcurrency", async () => {
      ctx.options.instanceConcurrency = 2;
      ctx.registerWorker("test-job", createWorker({ concurrency: 10 }));
      const job1 = JobFactory.build({ name: "test-job" });
      const job2 = JobFactory.build({ name: "test-job" });

      const spy = vi
        .spyOn(ctx.mockCollection, "findOneAndUpdate")
        .mockResolvedValueOnce(job1)
        .mockResolvedValueOnce(job2)
        .mockResolvedValue(null);

      await poll();

      const acquireCalls = spy.mock.calls.filter((args) => args[0]["status"] === JobStatus.PENDING);

      expect(acquireCalls).toHaveLength(2);
    });
  });
});
