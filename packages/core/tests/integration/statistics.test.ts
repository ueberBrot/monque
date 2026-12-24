import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { JobStatusType } from "@/jobs";
import { useSchedulers } from "@test-utils/test-utils";
import { JobFactory, JobFactoryHelpers } from "@tests/factories";

const build = (name: string, statuses: readonly JobStatusType[]) =>
  statuses.map((status) => JobFactory.build({ name, status }));

describe("getQueueStats", () => {
  const suite = useSchedulers("statistics-api");

  it("counts nothing in an empty collection", async () => {
    const { monque } = await suite.create();

    await expect(monque.getQueueStats()).resolves.toStrictEqual({
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      total: 0,
    });
  });

  it("counts the jobs of each status, for all names or for one", async () => {
    const { monque, collection } = await suite.create();

    const { PENDING, PROCESSING, COMPLETED, FAILED, CANCELLED } = JobStatus;
    await collection.insertMany([
      ...build("email", [PENDING, PENDING, PENDING, PROCESSING, COMPLETED, COMPLETED]),
      ...build("email", [FAILED, CANCELLED, CANCELLED]),
      ...build("sms", [PENDING, COMPLETED]),
    ]);

    await expect(monque.getQueueStats()).resolves.toMatchObject({
      pending: 4,
      processing: 1,
      completed: 3,
      failed: 1,
      cancelled: 2,
      total: 11,
    });
    await expect(monque.getQueueStats({ name: "email" })).resolves.toMatchObject({
      pending: 3,
      processing: 1,
      completed: 2,
      failed: 1,
      cancelled: 2,
      total: 9,
    });
  });

  it("averages the time from creation to completion", async () => {
    const { monque, collection } = await suite.create();
    const updatedAt = new Date();

    const completed = (age: number) =>
      JobFactoryHelpers.completed({ updatedAt, createdAt: new Date(updatedAt.getTime() - age) });

    await collection.insertMany([
      { ...completed(1000), lockedAt: updatedAt },
      completed(3000),
      { ...completed(9000), status: JobStatus.FAILED },
    ]);

    await expect(monque.getQueueStats()).resolves.toMatchObject({
      completed: 2,
      avgProcessingDurationMs: 2000,
    });
  });
});
