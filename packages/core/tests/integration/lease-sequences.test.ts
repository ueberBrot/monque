import { Collection } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { JobStatus, Monque } from "@/index";
import type { Job } from "@/index";
import { uniqueCollectionName, useSchedulers } from "@test-utils/test-utils";
import { createManualClock } from "@tests/setup/clock.js";
import { checkSequences, SEQUENCES_TIMEOUT } from "@tests/setup/random-sequences.js";
import { requireValue } from "@tests/setup/require-value.js";

import { createOperationLog, waitUntil } from "./helpers.js";

const LEASE = 300_000;
const HEARTBEAT = 30_000;
const MAX_LATE_RUNS = 3;

interface Run {
  readonly claimId: string;
  readonly end: (error?: Error) => void;
}

describe("random lease sequences", () => {
  const suite = useSchedulers("lease-sequences");
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A scheduler that claims, renews and recovers only when the test tells it to. */
  const createScheduler = async (
    collectionName: string,
    { now, onComplete }: { now: () => number; onComplete: () => void },
  ) => {
    const { clock, advance } = createManualClock(now());
    const collection = suite.db.collection(collectionName);
    const operations = createOperationLog();
    const runs = new Set<Run>();
    vi.spyOn(suite.db, "collection").mockReturnValueOnce(collection);

    const monque = new Monque(suite.db, {
      collectionName,
      // Both schedulers see the same dates, but their heartbeats come at different times.
      clock: { ...clock, now },
      instrumentation: operations.instrumentation,
      // With one ID, only the claim ID tells the claims of both schedulers apart.
      schedulerInstanceId: "shared",
      leaseDuration: LEASE,
      baseRetryInterval: 0,
      maxAttempts: 100,
      skipIndexCreation: true,
    });

    await monque.initialize();
    monque.pause("work");
    monque.on("job:complete", onComplete);
    monque.register("work", async ({ claimId }) => {
      const { promise, resolve, reject }: PromiseWithResolvers<void> = Promise.withResolvers();

      const run: Run = {
        claimId: requireValue(claimId),
        end: (error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        },
      };

      runs.add(run);

      try {
        await promise;
      } finally {
        runs.delete(run);
      }
    });
    monque.start();

    const claim = async () => {
      const before = runs.size;
      monque.resume("work");
      await waitUntil(() => runs.size > before);
      monque.pause("work");
      await waitUntil(operations.isIdle);
    };

    /** Pause while the claim is open, so that the scheduler has to give the job back. */
    const claimAndRelease = async () => {
      operations.onNextEnd("claim.acquire", () => {
        monque.pause("work");
      });
      await operations.waitForEnd("claim.release", () => {
        monque.resume("work");
      });
      await waitUntil(operations.isIdle);
    };

    return {
      runs,
      claim,
      claimAndRelease,
      failRelease: async () => {
        const update = vi.spyOn(collection, "updateMany");
        // The scheduler repeats a failed release once.
        update.mockRejectedValueOnce(new Error("offline"));
        update.mockRejectedValueOnce(new Error("offline"));
        await claimAndRelease();
        update.mockRestore();
      },
      beat: async () => {
        await operations.waitForEnd("recovery", () => {
          advance(HEARTBEAT);
        });
      },
      /** Renew the leases, but let them expire before the scheduler looks for expired ones. */
      beatAndExpire: async (expire: () => Promise<void>) => {
        const update = vi.spyOn(collection, "updateMany");
        update.mockImplementationOnce(async (...args) => {
          const renewed = await Collection.prototype.updateMany.apply(collection, args);
          await expire();

          return renewed;
        });
        await operations.waitForEnd("recovery", () => {
          advance(HEARTBEAT);
        });
        update.mockRestore();
      },
      end: async (run: Run, error?: Error) => {
        await operations.waitForEnd(error ? "result.fail" : "execution", () => {
          run.end(error);
        });
      },
      dispose: async () => {
        for (const run of runs) {
          run.end();
        }

        await monque.dispose();
      },
      enqueue: async () => await monque.enqueue("work", {}),
    };
  };

  type TestScheduler = Awaited<ReturnType<typeof createScheduler>>;

  const prepareLease = async () => {
    const collectionName = uniqueCollectionName("lease");
    const collection = suite.db.collection<Job>(collectionName);
    let results = 0;

    const startedAt = Date.now();

    const options = {
      now: () => startedAt,
      onComplete: () => {
        results += 1;
      },
    };

    const first = await createScheduler(collectionName, options);
    const second = await createScheduler(collectionName, options);
    const schedulers = [first, second];
    const { _id } = await first.enqueue();
    await first.claim();
    const [firstRun] = first.runs;

    const readJob = async () => {
      const job = requireValue(await collection.findOne({ _id }));
      const { claimId, leaseExpiresAt } = job;

      const runs = schedulers.flatMap((scheduler) =>
        [...scheduler.runs].map((run) => ({ scheduler, run })),
      );

      return {
        claimId,
        processing: job.status === JobStatus.PROCESSING,
        waiting: job.status === JobStatus.PENDING,
        expired: leaseExpiresAt?.getTime() === 0,
        holder: runs.find(({ run }) => run.claimId === claimId),
        late: runs.filter(({ run }) => run.claimId !== claimId),
      };
    };

    const expire = async () => {
      await collection.updateOne({ _id }, { $set: { leaseExpiresAt: new Date(0) } });
    };

    const whileWaiting = (step: string, action: () => Promise<void>) => async () => {
      const { waiting } = await readJob();

      if (!waiting) {
        return null;
      }

      await action();

      return step;
    };

    const beat = (scheduler: TestScheduler) => async () => {
      const { expired, holder, late } = await readJob();

      if (expired && holder && late.length === MAX_LATE_RUNS) {
        return null;
      }

      await scheduler.beat();

      if (holder?.scheduler === scheduler) {
        return "renew";
      }

      return expired ? "recover" : "find_nothing";
    };

    const endHolder = (step: string, error?: Error) => async () => {
      const { holder } = await readJob();
      await holder?.scheduler.end(holder.run, error);

      return holder ? step : null;
    };

    const endLate = (error?: Error) => async () => {
      const { late } = await readJob();
      const [oldest] = late;
      await oldest?.scheduler.end(oldest.run, error);

      return oldest ? "late_result" : null;
    };

    return {
      observe: async () => {
        const { processing, claimId, expired, holder, late } = await readJob();

        return {
          processing,
          expired,
          results,
          owned: claimId === firstRun?.claimId,
          held: holder !== undefined,
          late_runs: late.length,
        };
      },
      perform: {
        claimFirst: whileWaiting("reclaim", first.claim),
        claimSecond: whileWaiting("reclaim", second.claim),
        giveBack: whileWaiting("give_back", second.claimAndRelease),
        failToGiveBack: whileWaiting("abandon", first.failRelease),
        expire: async () => {
          const { processing } = await readJob();

          if (!processing) {
            return null;
          }

          await expire();

          return "expire";
        },
        beatFirst: beat(first),
        beatSecond: beat(second),
        expireDuringBeat: async () => {
          const { holder } = await readJob();
          await holder?.scheduler.beatAndExpire(expire);

          return holder ? "expire" : null;
        },
        complete: endHolder("complete"),
        fail: endHolder("fail", new Error("failed")),
        completeLate: endLate(),
        failLate: endLate(new Error("failed late")),
      },
      cleanup: async () => {
        await Promise.all(
          schedulers.map(async ({ dispose }) => {
            await dispose();
          }),
        );
      },
    };
  };

  it(
    "stores one result, whoever recovers the job and whichever handler ends first",
    async () => {
      await expect(
        checkSequences(
          "lease",
          {
            // The old handler still runs while the other scheduler has the job.
            first: ["expire", "beatSecond", "claimSecond"],
            // Repeated names make sequences with several claims more likely.
            actions: [
              "claimFirst",
              "claimFirst",
              "claimSecond",
              "claimSecond",
              "giveBack",
              "failToGiveBack",
              "failToGiveBack",
              "expire",
              "expire",
              "expire",
              "beatFirst",
              "beatFirst",
              "beatSecond",
              "beatSecond",
              "expireDuringBeat",
              "complete",
              "fail",
              "completeLate",
              "failLate",
            ],
            runs: 25,
          },
          prepareLease,
        ),
      ).resolves.toBeUndefined();
    },
    SEQUENCES_TIMEOUT,
  );
});
