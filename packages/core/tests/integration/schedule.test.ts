import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { useSchedulers, waitFor } from "@test-utils/test-utils.js";

const HOUR = 3_600_000;

describe("schedule", () => {
  const suite = useSchedulers("schedule");

  it("persists a pending job for the next date of its cron expression", async () => {
    const { monque, collection } = await suite.create();
    const data = { nested: { key: "value" }, array: [1, 2, 3] };
    const before = Date.now();
    const job = await monque.schedule("0 * * * *", "report", data);
    const { _id, createdAt, updatedAt, nextRunAt, ...fields } = job;

    expect(fields).toStrictEqual({
      data,
      name: "report",
      status: JobStatus.PENDING,
      priority: 0,
      failCount: 0,
      repeatInterval: "0 * * * *",
    });
    expect(createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(updatedAt).toStrictEqual(createdAt);
    expect(nextRunAt).toStrictEqual(new Date((Math.floor(createdAt.getTime() / HOUR) + 1) * HOUR));
    await expect(collection.findOne({ _id })).resolves.toStrictEqual(job);
  });

  it("returns the job of the same name that holds the unique key", async () => {
    const { monque, collection } = await suite.create();
    const options = { uniqueKey: "key" };
    const job = await monque.schedule("* * * * *", "report", { first: true }, options);

    await expect(
      monque.schedule("0 0 * * *", "report", { second: true }, options),
    ).resolves.toStrictEqual(job);
    await monque.schedule("* * * * *", "other", {}, options);
    await monque.schedule("* * * * *", "report", {});

    await expect(collection.countDocuments({ name: "report", uniqueKey: "key" })).resolves.toBe(1);
    await expect(collection.countDocuments()).resolves.toBe(3);
  });

  it("goes back to the cron dates when a retry succeeds", async () => {
    const { monque, collection } = await suite.create({ pollInterval: 50, baseRetryInterval: 10 });
    const dates: Date[] = [];
    let runs = 0;
    monque.on("job:fail", ({ job }) => {
      dates.push(job.nextRunAt);
    });
    monque.on("job:complete", ({ job }) => {
      dates.push(job.nextRunAt);
    });
    monque.register("report", () => {
      runs += 1;

      if (runs === 1) {
        throw new Error("First attempt failed");
      }
    });
    const { _id } = await monque.schedule("0 0 1 1 *", "report", {});
    await collection.updateOne({ _id }, { $set: { nextRunAt: new Date() } });
    const before = Date.now();
    monque.start();
    await waitFor(() => dates.length === 2);

    const [retry, next] = dates;

    expect(retry?.getTime()).toBeLessThan(before + HOUR);
    expect(next).toStrictEqual(new Date(new Date(before).getFullYear() + 1, 0, 1));
  });
});
