import { setTimeout as pauseFor } from "node:timers/promises";
import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { JobStateError, JobStatus, Monque, SchedulerStateError } from "@/index";
import type { MonqueOptions } from "@/index";
import { cleanupTestDb, getTestDb, uniqueCollectionName } from "@test-utils/test-utils";
import { act, checkSequences, SEQUENCES_TIMEOUT } from "@tests/setup/random-sequences.js";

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
  let db: Db;
  beforeAll(async () => {
    db = await getTestDb("random-sequences");
  });
  afterAll(async () => {
    await cleanupTestDb(db);
  });

  const createScheduler = async (collectionName: string, options: MonqueOptions = {}) => {
    const monque = new Monque(db, {
      collectionName,
      pollInterval: 20,
      safetyPollInterval: 20,
      skipIndexCreation: true,
      ...options,
    });

    await monque.initialize();

    return monque;
  };

  const isCompleted = async (collectionName: string) => {
    const jobs = await db.collection(collectionName).find().toArray();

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
            monque.start();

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
          first.start();

          return await nextStep();
        },
        startSecond: async () => {
          second.start();

          return await nextStep();
        },
        startBoth: async () => {
          first.start();
          second.start();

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
    const collection = db.collection(collectionName);
    const monque = await createScheduler(collectionName, { skipIndexCreation: false });
    const received: string[] = [];
    const heldJob = holdJobs(monque, received);
    const job = { name: "work", data: {}, uniqueKey: "shared" };
    const enqueue = async () => await monque.enqueue(job.name, job.data, job);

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
          monque.start();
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
    monque.start();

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
