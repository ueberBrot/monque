import { setTimeout as pauseFor } from "node:timers/promises";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { uniqueCollectionName, useSchedulers, waitFor } from "@test-utils/test-utils";

describe("concurrency", () => {
  const suite = useSchedulers("concurrency");

  it("runs each of 100 jobs once on three schedulers", async () => {
    const collectionName = uniqueCollectionName("jobs");
    const options = { collectionName, pollInterval: 50, safetyPollInterval: 50 };
    const first = await suite.create(options);
    const schedulers = [first, await suite.create(options), await suite.create(options)];
    const runs: number[] = [];
    const ids = Array.from({ length: 100 }, (_, id) => id);

    for (const { monque } of schedulers) {
      monque.register<{ id: number }>("parallel", async (job) => {
        runs.push(job.data.id);
        await pauseFor(10);
      });
    }

    await first.monque.enqueueMany(ids.map((id) => ({ name: "parallel", data: { id } })));

    for (const { monque } of schedulers) {
      monque.start();
    }

    await waitFor(
      async () =>
        (await first.collection.countDocuments({ status: JobStatus.COMPLETED })) === ids.length,
      { timeout: 30_000 },
    );

    expect(runs.toSorted((left, right) => left - right)).toStrictEqual(ids);
  });

  const drainWithLimits = async (instanceConcurrency: number, workerConcurrency: number) => {
    const { monque: scheduler } = await suite.create({
      pollInterval: 20,
      instanceConcurrency,
      workerConcurrency,
    });

    let active = 0;
    let peakWorker = 0;
    let peakInstance = 0;
    let completed = 0;
    const names = ["worker-a", "worker-b"];

    const register = (name: string) => {
      let workerActive = 0;

      scheduler.register(name, async () => {
        workerActive += 1;
        active += 1;
        peakWorker = Math.max(peakWorker, workerActive);
        peakInstance = Math.max(peakInstance, active);
        await pauseFor(45);
        workerActive -= 1;
        active -= 1;
      });
    };

    for (const name of names) {
      register(name);
    }

    scheduler.on("job:complete", () => {
      completed += 1;
    });

    const jobs = names.flatMap((name) =>
      Array.from({ length: 5 }, (_, id) => ({ name, data: { id } })),
    );

    try {
      await scheduler.enqueueMany(jobs);
      scheduler.start();
      await waitFor(() => completed === jobs.length);
    } finally {
      await scheduler.dispose();
    }

    return { peakWorker, peakInstance };
  };

  it("respects both limits while two workers drain the queue", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 10 }),
        async (instanceConcurrency, workerConcurrency) => {
          const peaks = await drainWithLimits(instanceConcurrency, workerConcurrency);
          expect(peaks.peakWorker).toBeLessThanOrEqual(workerConcurrency);
          expect(peaks.peakInstance).toBeLessThanOrEqual(instanceConcurrency);
        },
      ),
      {
        numRuns: 7,
        examples: [[4, 1]],
        plugins: [fc.interruptAfterTimeLimit(50_000, { failOnInterrupt: true })],
      },
    );
  }, 60_000);
});
