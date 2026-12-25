import { fromAny } from "@total-typescript/shoehorn";
import type { Db, ObjectId } from "mongodb";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vite-plus/test";

import { InvalidJobQueryError, Monque } from "@/index";
import type { JobCursorFilter, JobSelector } from "@/index";
import { cleanupTestDb, getTestDb, listJobs, uniqueCollectionName } from "@test-utils/test-utils";

interface QueryValidationOperation {
  name: string;
  run: (scheduler: Monque, filter: JobSelector) => Promise<void>;
}

const queryOperations = [
  {
    name: "getJobsWithCursor",
    run: async (scheduler, filter) => {
      await scheduler.getJobsWithCursor({ filter });
    },
  },
  {
    name: "getJobSummariesWithCursor",
    run: async (scheduler, filter) => {
      await scheduler.getJobSummariesWithCursor({ filter });
    },
  },
  {
    name: "getQueueStats",
    run: async (scheduler, filter) => {
      await scheduler.getQueueStats(filter);
    },
  },
  {
    name: "getQueueViewSummaries",
    run: async (scheduler, filter) => {
      await scheduler.getQueueViewSummaries(filter);
    },
  },
  {
    name: "cancelJobs",
    run: async (scheduler, filter) => {
      await scheduler.cancelJobs(filter);
    },
  },
  {
    name: "retryJobs",
    run: async (scheduler, filter) => {
      await scheduler.retryJobs(filter);
    },
  },
  {
    name: "deleteJobs",
    run: async (scheduler, filter) => {
      await scheduler.deleteJobs(filter);
    },
  },
] satisfies QueryValidationOperation[];

describe("Public query input validation", () => {
  let db: Db;
  let monque: Monque;
  beforeAll(async () => {
    db = await getTestDb("query-validation");
    monque = new Monque(db, { collectionName: uniqueCollectionName("query_validation") });
    await monque.initialize();
  });
  beforeEach(async () => {
    await monque.deleteJobs({});
    await monque.enqueue("alpha", {});
    await monque.enqueue("beta", {});
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it("rejects an empty name without broadening deletion to other Job Names", async () => {
    await expect(monque.deleteJobs({ name: "" })).rejects.toThrow(InvalidJobQueryError);
    const jobs = await listJobs(monque);
    expect(jobs.map((job) => job.name).toSorted()).toStrictEqual(["alpha", "beta"]);
    await expect(monque.deleteJobs({ name: "alpha" })).resolves.toStrictEqual({
      count: 1,
      errors: [],
    });
    await expect(listJobs(monque)).resolves.toMatchObject([{ name: "beta" }]);
  });

  it.each(queryOperations)(
    "rejects operators and unknown keys in $name without changing jobs",
    async ({ run }) => {
      const operator = fromAny<JobSelector, unknown>({ name: { $ne: null } });
      const unknownKey = fromAny<JobSelector, unknown>({ olderThan: undefined });
      await expect(run(monque, operator)).rejects.toThrow(InvalidJobQueryError);
      await expect(run(monque, unknownKey)).rejects.toThrow('Unknown job filter "olderThan"');
      const remainingJobs = await listJobs(monque);
      expect(remainingJobs.map((job) => job.status)).toStrictEqual(["pending", "pending"]);
    },
  );

  it.each([
    { status: { $ne: "processing" } },
    { status: [{ $regex: ".*" }] },
    { status: null },
    { status: "" },
    { status: ["pending", null] },
    { createdBefore: null },
    { createdBefore: { $gt: "" } },
    { createdAfter: new Date(Number.NaN) },
  ])("rejects invalid status or date selectors %j without changing jobs", async (input) => {
    // Deliberately cross the TypeScript boundary, as a JavaScript/JSON caller can.
    const filter = fromAny<JobSelector, unknown>(input);
    await expect(monque.getJobsWithCursor({ filter })).rejects.toThrow(InvalidJobQueryError);
    await expect(monque.cancelJobs(filter)).rejects.toThrow(InvalidJobQueryError);
    await expect(monque.retryJobs(filter)).rejects.toThrow(InvalidJobQueryError);
    await expect(monque.deleteJobs(filter)).rejects.toThrow(InvalidJobQueryError);
    const jobs = await listJobs(monque);
    expect(jobs.map((job) => job.status)).toStrictEqual(["pending", "pending"]);
  });

  it("preserves exact names, status arrays, and date bounds", async () => {
    await expect(
      listJobs(monque, { name: "alpha", status: ["pending", "failed"] }),
    ).resolves.toHaveLength(1);
    await expect(
      monque.cancelJobs({ name: "alpha", createdBefore: new Date(Date.now() + 1000) }),
    ).resolves.toStrictEqual({ count: 1, errors: [] });
    await expect(listJobs(monque, { name: "beta", status: "pending" })).resolves.toHaveLength(1);
  });

  it("distinguishes an empty status selection from an intentional empty selector", async () => {
    await expect(listJobs(monque, { status: [] })).resolves.toHaveLength(0);
    await expect(monque.deleteJobs({ status: [] })).resolves.toStrictEqual({
      count: 0,
      errors: [],
    });
    await expect(monque.deleteJobs({})).resolves.toStrictEqual({ count: 2, errors: [] });
  });

  it.each([
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    1001,
    Number.MAX_SAFE_INTEGER,
    null,
    "10",
  ])("rejects unsafe page size %s for every listing API", async (input) => {
    const options = { limit: fromAny<number, unknown>(input) };
    await expect(monque.getJobsWithCursor(options)).rejects.toThrow(InvalidJobQueryError);
    await expect(monque.getJobSummariesWithCursor(options)).rejects.toThrow(InvalidJobQueryError);
  });

  it("preserves pagination defaults and supports the maximum bounded page size", async () => {
    await Promise.all(Array.from({ length: 103 }, async () => await monque.enqueue("alpha", {})));
    const defaultCursorPage = await monque.getJobsWithCursor();
    expect(defaultCursorPage.jobs).toHaveLength(50);
    const fullPage = await monque.getJobsWithCursor({ limit: 1000 });
    expect(fullPage.jobs).toHaveLength(105);
    const summaryPage = await monque.getJobSummariesWithCursor({ limit: 1000 });
    expect(summaryPage.jobs).toHaveLength(105);
  });

  describe.each([null, false, 0, "", []])("malformed filter %j", (input) => {
    it.each(queryOperations.filter(({ name }) => name !== "cancelJobs" && name !== "retryJobs"))(
      "rejects $name instead of reading or changing all jobs",
      async ({ run }) => {
        const filter = fromAny<JobSelector, unknown>(input);
        await expect(run(monque, filter)).rejects.toThrow(InvalidJobQueryError);
        await expect(listJobs(monque)).resolves.toHaveLength(2);
      },
    );
  });

  it("does not interpret an operator object as a single-job ID", async () => {
    const input = fromAny<ObjectId, unknown>(JSON.parse('{"$ne":null}'));
    await expect(monque.getJob(input)).resolves.toBeNull();
    const job = await monque.enqueue("gamma", {});
    await expect(monque.getJob(job._id)).resolves.toStrictEqual(job);
    await expect(monque.getJob(job._id.toHexString())).resolves.toStrictEqual(job);
  });

  describe.each(["", null, 0, [], /alpha/u])("invalid cached-statistics name %j", (input) => {
    it.each(
      queryOperations.filter(
        ({ name }) =>
          name !== "getJobSummariesWithCursor" && name !== "cancelJobs" && name !== "retryJobs",
      ),
    )("rejects $name without broadening the filter", async ({ run }) => {
      await monque.getQueueStats();
      await monque.getQueueViewSummaries();
      const filter = fromAny<JobSelector, unknown>({ name: input });
      await expect(run(monque, filter)).rejects.toThrow(InvalidJobQueryError);
      await expect(listJobs(monque)).resolves.toHaveLength(2);
    });
  });

  it.each([
    { createdAtFrom: null },
    { createdAtTo: "2026-01-01" },
    { updatedAtFrom: { $ne: null } },
    { updatedAtTo: new Date(Number.NaN) },
    { nextRunAtFrom: 0 },
    { nextRunAtTo: [] },
  ])("rejects invalid cursor date ranges %j", async (input) => {
    const filter = fromAny<JobCursorFilter, unknown>(input);
    await expect(monque.getJobsWithCursor({ filter })).rejects.toThrow(InvalidJobQueryError);
    await expect(monque.getJobSummariesWithCursor({ filter })).rejects.toThrow(
      InvalidJobQueryError,
    );
  });
});
