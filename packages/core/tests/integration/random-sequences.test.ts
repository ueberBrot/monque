import { setTimeout as pauseFor } from "node:timers/promises";
import * as fc from "fast-check";
import { MongoServerError } from "mongodb";
import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { ConnectionError, JobStateError, JobStatus, Monque } from "@/index";
import type { MonqueOptions } from "@/index";
import { checkTrace } from "@test-utils/spock";
import { cleanupTestDb, getTestDb, uniqueCollectionName, waitFor } from "@test-utils/test-utils";

import { forEachSequential } from "./helpers";

const TIMEOUT = 180_000;

/** Long enough for a wrong claim or an early shutdown to show up in the next observation. */
const SETTLE_MS = 25;

interface Scenario<Action extends string> {
  observe: () => Promise<Record<string, boolean>>;
  /** Each action returns the model step it took, or null when it did not apply. */
  perform: Record<Action, () => Promise<string | null>>;
  /** ID of each job that a handler received. A handler must receive a job only once. */
  received?: readonly string[];
  cleanup: () => Promise<void>;
}

/** Run random sequences of the actions and check every step against `spec/<model>.spock`. */
const checkSequences = async <Action extends string>(
  model: string,
  { actions, runs }: { actions: readonly Action[]; runs: number },
  prepare: () => Promise<Scenario<Action>>,
): Promise<void> => {
  const sequences = fc.array(fc.constantFrom(...actions), { maxLength: 20, size: "max" });

  await fc.assert(
    fc.property(sequences, async (sequence) => {
      const { observe, perform, received = [], cleanup } = await prepare();

      try {
        const trace = createTrace(await observe());
        await forEachSequential(sequence, async (action) => {
          const step = await perform[action]();

          if (step !== null) {
            trace.step(step, await observe());
          }
        });
        await expect(checkTrace(model, trace)).resolves.toMatchObject({ kind: "matches" });
        expect(received).toStrictEqual([...new Set(received)]);
      } finally {
        await cleanup();
      }
    }),
    {
      numRuns: runs,
      // Stop before Vitest does, so that a failure still prints the sequence that caused it.
      plugins: [fc.interruptAfterTimeLimit(TIMEOUT - 15_000, { failOnInterrupt: true })],
    },
  );
};

const waitBriefly = async (condition: () => boolean | Promise<boolean>) => {
  await waitFor(condition, { interval: 5, timeout: 2000 });
};

/** Turn a synchronous call into an action that always takes the same step. */
const act = (step: string, change: () => void) => async () => {
  change();

  return await Promise.resolve(step);
};

/** Register a worker with one slot whose jobs run until the test releases them. */
const holdJobs = (monque: Monque, received: string[]) => {
  const running = new Set<() => void>();
  monque.register(
    "work",
    async (job) => {
      received.push(String(job._id));
      const { promise, resolve }: PromiseWithResolvers<void> = Promise.withResolvers();
      running.add(resolve);
      await promise;
      running.delete(resolve);
    },
    { concurrency: 1 },
  );

  return {
    isRunning: () => running.size > 0,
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
          running: monque.isHealthy(),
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
            return error instanceof ConnectionError && error.message.includes("disposed")
              ? "rejected_start"
              : "unexpected_error";
          }
        },
        beginJob: async () => {
          if (!monque.isHealthy() || heldJob.isRunning()) {
            return null;
          }

          await monque.enqueue("work", {});
          await waitBriefly(heldJob.isRunning);

          return "begin_job";
        },
        enqueueWhileStopped: async () => {
          if (monque.isHealthy() || disposed) {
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
          await waitBriefly(async () => await isCompleted(collectionName));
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
        if (!first.isHealthy() && !second.isHealthy()) {
          await pauseFor(SETTLE_MS);

          return "wait";
        }

        await waitBriefly(isClaimed);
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
          await waitBriefly(async () => await isCompleted(collectionName));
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
          await waitBriefly(heldJob.isRunning);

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
            const isDuplicate =
              error instanceof ConnectionError &&
              error.cause instanceof MongoServerError &&
              error.cause.code === 11_000;

            return isDuplicate ? "rejected_retry" : "unexpected_error";
          }
        },
      },
      cleanup: async () => {
        heldJob.release();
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
    TIMEOUT,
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
    TIMEOUT,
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
    TIMEOUT,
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
    TIMEOUT,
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
    TIMEOUT,
  );
});
