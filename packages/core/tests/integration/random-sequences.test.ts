import { setTimeout as pauseFor } from "node:timers/promises";
import { describe, expect, it } from "vite-plus/test";

import { JobStateError, JobStatus, SchedulerStateError } from "@/index";
import type { Job, Monque, MonqueOptions } from "@/index";
import { documentToJob } from "@/jobs";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { uniqueCollectionName, useSchedulers } from "@test-utils/test-utils";
import { createMockContext } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { act, checkSequences, SEQUENCES_TIMEOUT } from "@tests/setup/random-sequences.js";
import { requireValue } from "@tests/setup/require-value.js";

import { createOperationLog, waitUntil } from "./helpers.js";

/** Long enough for a wrong claim or an early shutdown to show up in the next observation. */
const SETTLE_MS = 25;

/** Register a worker whose jobs run until the test releases them. */
const holdJobs = (monque: Monque, received: string[], { name = "work", concurrency = 1 } = {}) => {
  const running = new Set<() => void>();

  const register = (slots: number) => {
    monque.register(
      name,
      async (job) => {
        received.push(String(job._id));
        const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
        running.add(resolve);
        await promise;
        running.delete(resolve);
      },
      { concurrency: slots, replace: true },
    );
  };

  register(concurrency);

  return {
    replace: register,
    isRunning: () => running.size > 0,
    count: () => running.size,
    releaseOne: () => {
      const [release] = running;

      if (release) {
        running.delete(release);
        release();
      }
    },
    release: () => {
      for (const release of running) {
        release();
      }
    },
  };
};

describe("random call sequences", () => {
  const suite = useSchedulers("random-sequences");

  const createScheduler = async (collectionName: string, options: MonqueOptions = {}) => {
    const { monque } = await suite.create({
      collectionName,
      pollInterval: 20,
      safetyPollInterval: 20,
      skipIndexCreation: true,
      ...options,
    });

    return monque;
  };

  const isCompleted = async (collectionName: string) => {
    const jobs = await suite.db.collection(collectionName).find().toArray();

    return jobs.length > 0 && jobs.every((job) => job["status"] === JobStatus.COMPLETED);
  };

  const prepareAdmission = async () => {
    const monque = await createScheduler(uniqueCollectionName("admission"));

    return {
      observe: async () =>
        await Promise.resolve({
          global_pause: monque.isPaused(),
          blocked: monque.isPaused("work"),
        }),
      perform: {
        pauseWorker: act("pause_worker", () => {
          monque.pause("work");
        }),
        pauseAll: act("pause_all", () => {
          monque.pause();
        }),
        resumeWorker: act("resume_worker", () => {
          monque.resume("work");
        }),
        resumeAll: act("resume_all", () => {
          monque.resume();
        }),
      },
      cleanup: async () => {
        await monque.dispose();
      },
    };
  };

  const prepareLifecycle = async () => {
    const collectionName = uniqueCollectionName("lifecycle");
    const monque = await createScheduler(collectionName);
    const received: string[] = [];
    const heldJob = holdJobs(monque, received);
    const shutdowns: Promise<void>[] = [];
    let pendingStops = 0;
    let disposed = false;
    let closed = false;

    const stop = async () => {
      pendingStops += 1;
      await monque.stop();
      pendingStops -= 1;
    };

    const dispose = async () => {
      disposed = true;
      await monque.dispose();
      closed = true;
    };

    const settle = async () => {
      await (heldJob.isRunning() ? pauseFor(SETTLE_MS) : Promise.all(shutdowns));
    };

    return {
      received,
      observe: async () =>
        await Promise.resolve({
          running: monque.isRunning(),
          busy: heldJob.isRunning(),
          draining: pendingStops > 0,
          closed,
        }),
      perform: {
        start: async () => {
          try {
            await monque.start();

            return await Promise.resolve("start");
          } catch (error) {
            return error instanceof SchedulerStateError && error.message.includes("disposed")
              ? "rejected_start"
              : "unexpected_error";
          }
        },
        beginJob: async () => {
          if (!monque.isRunning() || heldJob.isRunning()) {
            return null;
          }

          await monque.enqueue("work", {});
          await waitUntil(heldJob.isRunning);

          return "begin_job";
        },
        enqueueWhileStopped: async () => {
          if (monque.isRunning() || disposed) {
            return null;
          }

          const { _id } = await monque.enqueue("work", {});
          await pauseFor(SETTLE_MS);
          await monque.deleteJob(_id.toHexString());

          return "enqueue_while_stopped";
        },
        stop: async () => {
          shutdowns.push(stop());
          await settle();

          return "stop";
        },
        finishJob: async () => {
          if (!heldJob.isRunning()) {
            return null;
          }

          heldJob.release();
          await waitUntil(async () => await isCompleted(collectionName));
          await Promise.all(shutdowns);

          return "finish_job";
        },
        dispose: async () => {
          shutdowns.push(dispose());
          await settle();

          return "dispose";
        },
      },
      cleanup: async () => {
        heldJob.release();
        await monque.dispose();
      },
    };
  };

  const prepareManagement = async () => {
    const monque = await createScheduler(uniqueCollectionName("management"));
    const { _id } = await monque.enqueue("work", {});
    const id = _id.toHexString();

    return {
      observe: async () => {
        const job = await monque.getJob(_id);

        return {
          pending: job?.status === JobStatus.PENDING,
          cancelled: job?.status === JobStatus.CANCELLED,
          deleted: job === null,
        };
      },
      perform: {
        cancel: async () => ((await monque.cancelJob(id)) === null ? "missing" : "cancel"),
        retry: async () => {
          try {
            return (await monque.retryJob(id)) === null ? "missing" : "retry";
          } catch (error) {
            return error instanceof JobStateError ? "rejected_retry" : "unexpected_error";
          }
        },
        remove: async () => ((await monque.deleteJob(id)) ? "remove" : "missing"),
      },
      cleanup: async () => {
        await monque.dispose();
      },
    };
  };

  const prepareOwnership = async () => {
    const collectionName = uniqueCollectionName("ownership");

    const [first, second] = await Promise.all([
      createScheduler(collectionName, { schedulerInstanceId: "first" }),
      createScheduler(collectionName, { schedulerInstanceId: "second" }),
    ]);

    const received: string[] = [];
    const firstJob = holdJobs(first, received);
    const secondJob = holdJobs(second, received);
    const isClaimed = () => firstJob.isRunning() || secondJob.isRunning();
    const stops: Promise<void>[] = [];
    let done = false;
    const { _id } = await first.enqueue("work", {});

    /** Name the step that the schedulers took after a start or a stop. */
    const nextStep = async () => {
      const claimed = isClaimed();

      if (!claimed && !done) {
        if (!first.isRunning() && !second.isRunning()) {
          await pauseFor(SETTLE_MS);

          return "wait";
        }

        await waitUntil(isClaimed);
      }

      await pauseFor(SETTLE_MS);

      if (done) {
        return "idle";
      }

      if (claimed) {
        return "hold";
      }

      return firstJob.isRunning() ? "claim_first" : "claim_second";
    };

    return {
      received,
      observe: async () => {
        const job = await first.getJob(_id);

        return {
          first: firstJob.isRunning() && job?.claimedBy === "first",
          second: secondJob.isRunning() && job?.claimedBy === "second",
          done: job?.status === JobStatus.COMPLETED,
        };
      },
      perform: {
        startFirst: async () => {
          await first.start();

          return await nextStep();
        },
        startSecond: async () => {
          await second.start();

          return await nextStep();
        },
        startBoth: async () => {
          await first.start();
          await second.start();

          return await nextStep();
        },
        stopFirst: async () => {
          stops.push(first.stop());

          return await nextStep();
        },
        stopSecond: async () => {
          stops.push(second.stop());

          return await nextStep();
        },
        finish: async () => {
          if (!isClaimed()) {
            return null;
          }

          firstJob.release();
          secondJob.release();
          await waitUntil(async () => await isCompleted(collectionName));
          done = true;

          return "finish";
        },
      },
      cleanup: async () => {
        firstJob.release();
        secondJob.release();
        await Promise.all([...stops, first.dispose(), second.dispose()]);
      },
    };
  };

  const prepareDeduplication = async () => {
    const collectionName = uniqueCollectionName("deduplication");
    const collection = suite.db.collection(collectionName);
    const monque = await createScheduler(collectionName, { skipIndexCreation: false });
    const received: string[] = [];
    const heldJob = holdJobs(monque, received);
    const job = { job: "work", data: {}, uniqueKey: "shared" };
    const enqueue = async () => await monque.enqueue(job.job, job.data, job);

    return {
      received,
      observe: async () => {
        const count = await collection.countDocuments({
          status: { $in: [JobStatus.PENDING, JobStatus.PROCESSING] },
        });

        return { active: count > 0, duplicate: count > 1 };
      },
      perform: {
        enqueue: async () => {
          await enqueue();

          return "enqueue";
        },
        enqueueTogether: async () => {
          await Promise.all([
            monque.enqueueMany([job, job]),
            monque.enqueueMany([job, job]),
            enqueue(),
          ]);

          return "enqueue";
        },
        cancel: async () => {
          const pending = await collection.findOne({ status: JobStatus.PENDING });

          if (!pending) {
            return null;
          }

          await monque.cancelJob(pending._id.toHexString());

          return "cancel";
        },
        claim: async () => {
          if (heldJob.isRunning()) {
            return null;
          }

          await enqueue();
          await monque.start();
          await waitUntil(heldJob.isRunning);

          return "enqueue";
        },
        finish: async () => {
          if (!heldJob.isRunning()) {
            return null;
          }

          heldJob.release();
          await monque.stop();

          return "finish";
        },
        retry: async () => {
          const cancelled = await collection.findOne({ status: JobStatus.CANCELLED });

          if (!cancelled) {
            return null;
          }

          try {
            await monque.retryJob(cancelled._id.toHexString());

            return "retry";
          } catch (error) {
            return error instanceof JobStateError ? "rejected_retry" : "unexpected_error";
          }
        },
      },
      cleanup: async () => {
        heldJob.release();
        await monque.dispose();
      },
    };
  };

  const prepareRecurrence = async () => {
    const { clock, advance } = createManualClock(Date.UTC(2026, 0, 1, 12));
    const collection = suite.db.collection(uniqueCollectionName("recurrence"));
    const ctx = { ...createMockContext(), collection, clock };
    const intake = new JobIntake(ctx);
    const ownership = new JobOwnership(ctx);
    const crons = ["0 0 * * *", "0 6 * * *"] as const;
    let other = false;
    let claims = 0;
    let running: Job | null = null;

    const schedule = async () =>
      await intake.schedule(
        "work",
        {},
        { cron: crons[other ? 1 : 0], timezone: "UTC", uniqueKey: "key" },
      );

    const { _id } = await schedule();
    const read = async () => documentToJob(requireValue(await collection.findOne({ _id })));

    return {
      observe: async () => {
        const { repeatInterval, nextRunAt, status, failCount } = await read();
        const retrying = failCount > 0;

        return {
          retrying,
          other: repeatInterval === crons[1],
          running: status === JobStatus.PROCESSING,
          // The date of a retry comes from neither expression.
          ...(!retrying && { other_date: nextRunAt.getUTCHours() === 6 }),
        };
      },
      perform: {
        change: async () => {
          other = !other;
          await schedule();

          return "change";
        },
        repeat: async () => {
          await schedule();

          return "repeat";
        },
        claim: async () => {
          if (running) {
            return null;
          }

          const { nextRunAt } = await read();
          advance(nextRunAt.getTime() - clock.now());
          claims += 1;

          const { jobs } = await ownership.claim(
            "work",
            [String(claims)],
            new AbortController().signal,
          );

          running = requireValue(jobs[0]);

          return "claim";
        },
        complete: async () => {
          if (!running) {
            return null;
          }

          await ownership.completeOwned(running, new Date(clock.now()));
          running = null;

          return "complete";
        },
        fail: async () => {
          if (!running) {
            return null;
          }

          await ownership.failOwned(running, new Error("Failed"), {
            maxAttempts: 100,
            baseRetryInterval: 1000,
            maxBackoffDelay: 1000,
          });
          running = null;

          return "fail";
        },
      },
      cleanup: async () => {
        await collection.drop();
      },
    };
  };

  const prepareConcurrency = async () => {
    const received: string[] = [];
    const operations = createOperationLog();

    const monque = await createScheduler(uniqueCollectionName("concurrency"), {
      instanceConcurrency: 3,
      instrumentation: operations.instrumentation,
    });

    const holdQueue = (name: string) => {
      const held = holdJobs(monque, received, { name, concurrency: 2 });
      let slots = 2;
      let unfinished = 0;
      const waiting = () => unfinished - held.count();

      return {
        ...held,
        waiting,
        /** How many jobs run if only this worker claims. */
        claimable: () => Math.max(held.count(), Math.min(slots, unfinished)),
        slots: () => slots,
        replace: (concurrency: number) => {
          slots = concurrency;
          held.replace(concurrency);
        },
        enqueue: async () => {
          if (waiting() === 3) {
            return null;
          }

          unfinished += 1;
          await monque.enqueue(name, {});

          return `enqueue_${name}`;
        },
        finish: async () => {
          if (!held.isRunning()) {
            return await Promise.resolve(null);
          }

          unfinished -= 1;
          held.releaseOne();

          return `finish_${name}`;
        },
      };
    };

    const first = holdQueue("first");
    const second = holdQueue("second");
    await monque.start();

    const replaceFirst = (slots: number) =>
      act("replace_first", () => {
        first.replace(slots);
      });

    /** Replace the worker after MongoDB claimed the new job, but before the scheduler knows it. */
    const replaceDuringClaim = (slots: number) => async () => {
      if (first.count() >= first.slots() || first.count() + second.count() === 3) {
        return null;
      }

      operations.onNextEnd("claim.acquire", () => {
        first.replace(slots);
      });
      await first.enqueue();
      await waitUntil(() => first.slots() === slots);

      return "enqueue_and_replace_first";
    };

    return {
      received,
      observe: async () =>
        await Promise.resolve({
          first_slots: first.slots(),
          first_waiting: first.waiting(),
          first_running: first.count(),
          second_waiting: second.waiting(),
          second_running: second.count(),
        }),
      perform: {
        enqueueFirst: first.enqueue,
        enqueueSecond: second.enqueue,
        finishFirst: first.finish,
        finishSecond: second.finish,
        replaceWithOneSlot: replaceFirst(1),
        replaceWithThreeSlots: replaceFirst(3),
        replaceWithOneSlotDuringClaim: replaceDuringClaim(1),
        replaceWithThreeSlotsDuringClaim: replaceDuringClaim(3),
      },
      settle: async () => {
        const claimable = Math.min(3, first.claimable() + second.claimable());
        await waitUntil(() => first.count() + second.count() >= claimable);
        await pauseFor(SETTLE_MS);
      },
      cleanup: async () => {
        first.release();
        second.release();
        await monque.dispose();
      },
    };
  };

  it(
    "keeps a worker blocked while either pause applies",
    async () => {
      await expect(
        checkSequences(
          "admission",
          { actions: ["pauseWorker", "pauseAll", "resumeWorker", "resumeAll"], runs: 40 },
          prepareAdmission,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "finishes a running job through stop, restart and disposal",
    async () => {
      await expect(
        checkSequences(
          "lifecycle",
          {
            // Repeated names make sequences that shut down during a job more likely.
            actions: [
              "start",
              "start",
              "beginJob",
              "beginJob",
              "beginJob",
              "enqueueWhileStopped",
              "stop",
              "finishJob",
              "dispose",
            ],
            runs: 40,
          },
          prepareLifecycle,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "gives a job one valid status through cancel, retry and delete",
    async () => {
      await expect(
        checkSequences(
          "management",
          { actions: ["cancel", "retry", "remove"], runs: 40 },
          prepareManagement,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "runs a job on one of two schedulers however they start and stop",
    async () => {
      await expect(
        checkSequences(
          "ownership",
          {
            actions: [
              "startFirst",
              "startSecond",
              "startBoth",
              "stopFirst",
              "stopSecond",
              "finish",
            ],
            runs: 25,
          },
          prepareOwnership,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "keeps one active job per unique key",
    async () => {
      await expect(
        checkSequences(
          "deduplication",
          {
            actions: ["enqueue", "enqueueTogether", "cancel", "claim", "finish", "retry"],
            runs: 40,
          },
          prepareDeduplication,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "plans each run of a recurring job with its current cron expression",
    async () => {
      await expect(
        checkSequences(
          "recurrence",
          { actions: ["change", "repeat", "claim", "complete", "fail"], runs: 60 },
          prepareRecurrence,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );

  it(
    "fills every free slot, but never more than the current worker and the instance allow",
    async () => {
      await expect(
        checkSequences(
          "concurrency",
          {
            actions: [
              "enqueueFirst",
              "enqueueFirst",
              "enqueueSecond",
              "enqueueSecond",
              "finishFirst",
              "finishSecond",
              "replaceWithOneSlot",
              "replaceWithThreeSlots",
              "replaceWithOneSlotDuringClaim",
              "replaceWithThreeSlotsDuringClaim",
            ],
            runs: 25,
          },
          prepareConcurrency,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );
});
