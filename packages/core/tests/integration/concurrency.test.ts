import { setTimeout as pauseFor } from "node:timers/promises";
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

    await first.monque.enqueueMany(ids.map((id) => ({ job: "parallel", data: { id } })));

    await Promise.all(
      schedulers.map(async ({ monque }) => {
        await monque.start();
      }),
    );

    await waitFor(
      async () =>
        (await first.collection.countDocuments({ status: JobStatus.COMPLETED })) === ids.length,
      { timeout: 30_000 },
    );

    expect(runs.toSorted((left, right) => left - right)).toStrictEqual(ids);
  });
});
