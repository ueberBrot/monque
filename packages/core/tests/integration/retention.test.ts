import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import {
  minutesFromNow,
  uniqueCollectionName,
  useSchedulers,
  waitFor,
} from "@test-utils/test-utils.js";
import { JobFactory } from "@tests/factories/job.factory.js";

const statuses = Object.values(JobStatus);

describe("job retention", () => {
  const suite = useSchedulers("retention");

  it.each([JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED])(
    "deletes only %s jobs older than the retention, again and again",
    async (status) => {
      const options = {
        collectionName: uniqueCollectionName("jobs"),
        jobRetention: { [status]: 60_000, interval: 50 },
      };

      const { monque: first, collection } = await suite.create(options);
      const { monque: second } = await suite.create(options);
      const old = { updatedAt: minutesFromNow(-2), createdAt: minutesFromNow(-2) };

      const kept = [
        JobFactory.build({ status, createdAt: minutesFromNow(-2) }),
        ...statuses
          .filter((other) => other !== status)
          .map((other) => JobFactory.build({ ...old, name: "idle", status: other })),
      ];

      const ids = kept.map(({ _id }) => _id);
      const countExpired = async () => await collection.countDocuments({ _id: { $nin: ids } });

      await collection.insertMany([...kept, JobFactory.build({ ...old, status })]);
      first.start();
      second.start();
      await waitFor(async () => (await countExpired()) === 0);
      await collection.insertOne(JobFactory.build({ ...old, status }));
      await waitFor(async () => (await countExpired()) === 0);

      await expect(collection.countDocuments()).resolves.toBe(kept.length);
    },
  );

  it("deletes cancelled jobs at once with a retention of zero, and keeps an existing index", async () => {
    const collectionName = uniqueCollectionName("jobs");
    const collection = suite.db.collection<Job>(collectionName);
    await collection.createIndexes([
      {
        key: { status: 1, updatedAt: 1 },
        background: true,
        partialFilterExpression: {
          status: { $in: [JobStatus.COMPLETED, JobStatus.FAILED] },
          updatedAt: { $exists: true },
        },
      },
    ]);
    const { monque } = await suite.create({ collectionName, jobRetention: { cancelled: 0 } });
    const job = await monque.enqueue("cancel-me", {});
    await monque.cancelJob(job._id.toHexString());
    monque.start();
    await waitFor(async () => (await monque.getJob(job._id)) === null);
    const indexes = await collection.indexes();

    expect(indexes.map(({ name }) => name)).toContain("status_1_updatedAt_1");
  });
});
