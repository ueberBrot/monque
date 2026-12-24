import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { useSchedulers } from "@test-utils/test-utils.js";

import { readExplanation } from "./mongo-observations";

describe("indexes", () => {
  const suite = useSchedulers("indexes");

  it("creates the indexes of the job collection", async () => {
    const { collection } = await suite.create();
    const indexes = await collection.indexes();

    expect(
      indexes.map(({ name, unique }) => (unique === true ? `${name} unique` : name)),
    ).toStrictEqual([
      "_id_",
      "status_1_nextRunAt_1",
      "name_1_uniqueKey_1 unique",
      "name_1_status_1",
      "createdAt_-1__id_-1",
      "name_1_createdAt_-1__id_-1",
      "status_1_createdAt_-1__id_-1",
      "updatedAt_-1__id_-1",
      "nextRunAt_-1__id_-1",
      "claimedBy_1_status_1",
      "lastHeartbeat_1_status_1",
      "name_1_status_1_nextRunAt_1_claimedBy_1",
      "name_1_status_1_priority_-1_nextRunAt_1__id_1",
      "status_1_lockedAt_1_lastHeartbeat_1",
    ]);
  });

  it("adds an index for each kind of retention", async () => {
    const { collection } = await suite.create({ jobRetention: { completed: 1000, cancelled: 0 } });
    const indexes = await collection.indexes();

    expect(
      indexes
        .slice(-2)
        .map(({ key, partialFilterExpression }) => ({ key, partialFilterExpression })),
    ).toStrictEqual([
      {
        key: { status: 1, updatedAt: 1 },
        partialFilterExpression: {
          status: { $in: [JobStatus.COMPLETED, JobStatus.FAILED] },
          updatedAt: { $exists: true },
        },
      },
      { key: { updatedAt: 1 }, partialFilterExpression: { status: JobStatus.CANCELLED } },
    ]);
  });

  it("finds the jobs of an owner through an index", async () => {
    const { collection } = await suite.create();

    const explanation = await collection
      .find({ claimedBy: "owner", status: JobStatus.PROCESSING })
      .explain("executionStats");

    expect(JSON.stringify(readExplanation(explanation).winningPlan)).toContain(
      '"indexName":"claimedBy_1_status_1"',
    );
  });
});
