import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { JobStatus } from "@/jobs";
import { defineJob } from "@/scheduler";
import { useSchedulers } from "@test-utils/test-utils";
import { JobFactory, JobFactoryHelpers } from "@tests/factories";

const { PENDING, PROCESSING, FAILED, CANCELLED } = JobStatus;

const build = (name: string, statuses: readonly JobStatus[]) =>
  statuses.map((status) => JobFactory.build({ name, status }));

const NO_JOBS = { pending: 0, processing: 0, completed: 0, failed: 0, cancelled: 0, total: 0 };

describe("statistics", () => {
  const suite = useSchedulers("statistics-api");

  it("counts the jobs of each status, for all names or for one", async () => {
    const { monque, collection } = await suite.create({ statsCacheTtl: 0 });
    await expect(monque.getQueueStats()).resolves.toStrictEqual(NO_JOBS);

    await collection.insertMany([
      ...build("email", [PENDING, PENDING, PENDING, PROCESSING, FAILED, CANCELLED, CANCELLED]),
      ...build("sms", [PENDING, FAILED]),
    ]);

    await expect(monque.getQueueStats()).resolves.toStrictEqual({
      ...NO_JOBS,
      pending: 4,
      processing: 1,
      failed: 2,
      cancelled: 2,
      total: 9,
    });
    await expect(monque.getQueueStats({ name: "email" })).resolves.toStrictEqual({
      ...NO_JOBS,
      pending: 3,
      processing: 1,
      failed: 1,
      cancelled: 2,
      total: 7,
    });
  });

  it("averages the time from creation to completion, at least 0 if clocks differ", async () => {
    const { monque, collection } = await suite.create();
    const updatedAt = new Date();

    const completed = (age: number) =>
      JobFactoryHelpers.completed({ updatedAt, createdAt: new Date(updatedAt.getTime() - age) });

    await collection.insertMany([
      { ...completed(1000), lockedAt: updatedAt },
      completed(5000),
      completed(-9000),
      { ...completed(9000), status: FAILED },
    ]);

    await expect(monque.getQueueStats()).resolves.toMatchObject({
      completed: 3,
      avgTimeToCompletionMs: 2000,
    });
  });

  it("shows the jobs and the worker of each name, sorted by name", async () => {
    const { monque, collection } = await suite.create({
      statsCacheTtl: 0,
      maxAttempts: 2,
      baseRetryInterval: 25,
    });

    await expect(monque.getQueueViewSummaries()).resolves.toStrictEqual([]);
    await collection.insertMany([
      ...build("both", [PENDING, FAILED]),
      ...build("a job", [PENDING]),
    ]);
    monque.register("worker", () => {});
    monque.register(defineJob("both", { schema: z.object({}) }), () => {}, {
      concurrency: 4,
      maxAttempts: 4,
      baseRetryInterval: 0,
      maxBackoffDelay: 100,
    });
    monque.pause("both");

    const both = {
      name: "both",
      hasPersistedJobs: true,
      hasRegisteredWorker: true,
      stats: { ...NO_JOBS, pending: 1, failed: 1, total: 2 },
      worker: {
        concurrency: 4,
        activeCount: 0,
        paused: true,
        hasSchema: true,
        maxAttempts: 4,
        baseRetryInterval: 0,
        maxBackoffDelay: 100,
      },
    };

    await expect(monque.getQueueViewSummaries({ name: "both" })).resolves.toStrictEqual([both]);
    await expect(monque.getQueueViewSummaries({ name: "missing" })).resolves.toStrictEqual([]);
    await expect(monque.getQueueViewSummaries()).resolves.toStrictEqual([
      {
        name: "a job",
        hasPersistedJobs: true,
        hasRegisteredWorker: false,
        stats: { ...NO_JOBS, pending: 1, total: 1 },
        worker: null,
      },
      both,
      {
        name: "worker",
        hasPersistedJobs: false,
        hasRegisteredWorker: true,
        stats: NO_JOBS,
        worker: {
          concurrency: 5,
          activeCount: 0,
          paused: false,
          hasSchema: false,
          maxAttempts: 2,
          baseRetryInterval: 25,
          maxBackoffDelay: 86_400_000,
        },
      },
    ]);
  });
});
