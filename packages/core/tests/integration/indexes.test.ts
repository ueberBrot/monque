import { Long } from "mongodb";
import type { Document } from "mongodb";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { JobStatus } from "@/jobs";
import { minutesFromNow, uniqueCollectionName, useSchedulers } from "@test-utils/test-utils.js";
import { JobFactory } from "@tests/factories";
import { requireValue } from "@tests/setup/require-value.js";

import { spyOnNextCollection } from "./helpers.js";

const executionStatsSchema = z.object({
  totalKeysExamined: z.number(),
  totalDocsExamined: z.number(),
  executionStages: z.object({ nWouldModify: z.number().optional() }).optional(),
});

const explainSchema = z.object({
  queryPlanner: z.object({ winningPlan: z.unknown() }).optional(),
  executionStats: executionStatsSchema.optional(),
  stages: z
    .array(z.object({ $cursor: z.object({ executionStats: executionStatsSchema }).optional() }))
    .optional(),
});

/** MongoDB puts the statistics of an aggregation at the root or into its cursor stage. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- This parser validates the output of MongoDB.
const readExplanation = (value: unknown) => {
  const { queryPlanner, executionStats, stages } = explainSchema.parse(value);

  return {
    winningPlan: queryPlanner?.winningPlan,
    stats: requireValue(executionStats ?? stages?.[0]?.$cursor?.executionStats),
  };
};

describe("indexes", () => {
  const suite = useSchedulers("indexes");
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates the indexes of the job collection", async () => {
    const { collection } = await suite.create();
    const indexes = await collection.indexes();

    expect(
      indexes.map(({ name, unique }) => (unique === true ? `${name} unique` : name)),
    ).toStrictEqual([
      "_id_",
      "status_1_nextRunAt_1",
      "name_1_uniqueKey_1 unique",
      "createdAt_-1__id_-1",
      "name_1_createdAt_-1__id_-1",
      "status_1_createdAt_-1__id_-1",
      "updatedAt_-1__id_-1",
      "nextRunAt_-1__id_-1",
      "claimedBy_1_status_1",
      "name_1_status_1_nextRunAt_1_claimedBy_1",
      "name_1_status_1_priority_-1_nextRunAt_1__id_1",
    ]);
  });

  it("adds an index for each kind of retention, and keeps the same one of the application", async () => {
    const collectionName = uniqueCollectionName("retention");

    const finished = {
      key: { status: 1, updatedAt: 1 },
      partialFilterExpression: {
        status: { $in: [JobStatus.COMPLETED, JobStatus.FAILED] },
        updatedAt: { $exists: true },
      },
    } as const;

    await suite.db
      .collection(collectionName)
      .createIndexes([{ ...finished, name: "status_1_updatedAt_1", background: true }]);
    const jobRetention = { completed: 1000, cancelled: 0 };
    const { collection } = await suite.create({ collectionName, jobRetention });
    const indexes = await collection.indexes();

    expect(
      indexes.flatMap(({ key, partialFilterExpression }) =>
        "updatedAt" in key && partialFilterExpression ? [{ key, partialFilterExpression }] : [],
      ),
    ).toStrictEqual([
      finished,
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

  it.each(["asc", "desc"] as const)(
    "reads a page without a look at the pages before it, also of jobs without a valid date (%s)",
    async (direction) => {
      const collectionName = uniqueCollectionName("pages");
      const observed = spyOnNextCollection(suite.db, collectionName);
      const { monque, collection } = await suite.create({ collectionName });
      await collection.insertMany(
        Array.from({ length: 900 }, (_, data) => JobFactory.build({ data })),
      );
      await collection.updateMany({ data: { $lt: 300 } }, { $unset: { nextRunAt: "" } });
      await collection.updateMany({ data: { $gte: 600 } }, [
        { $set: { nextRunAt: { $toDate: Long.fromNumber(9e15) } } },
      ]);
      const reads = vi.spyOn(observed, "aggregate");

      const readPages = async (cursor: string | null): Promise<void> => {
        const page = await monque.getJobsWithCursor({
          cursor,
          limit: 100,
          sort: { by: "nextRunAt", direction },
        });

        if (page.hasNextPage) {
          await readPages(page.cursor);
        }
      };

      await readPages(null);
      expect(reads).toHaveBeenCalledTimes(9);

      const explanations = await Promise.all(
        reads.mock.calls.map(
          async ([pipeline]) => await collection.aggregate(pipeline).explain("executionStats"),
        ),
      );

      expect(
        Math.max(...explanations.map((value) => readExplanation(value).stats.totalKeysExamined)),
      ).toBeLessThan(110);
    },
  );

  it.each([
    { label: "its own indexes", skipIndexCreation: false },
    { label: "only the index of 1.x that the application manages", skipIndexCreation: true },
  ])(
    "discovers and claims jobs without a look at 1000 future ones, with $label",
    async ({ skipIndexCreation }) => {
      const collectionName = uniqueCollectionName("backlog");
      const observed = spyOnNextCollection(suite.db, collectionName);

      const { monque, collection } = await suite.create({
        collectionName,
        skipIndexCreation,
        defaultWorkerConcurrency: 1,
      });

      if (skipIndexCreation) {
        await collection.createIndexes([
          { key: { name: 1, status: 1, nextRunAt: 1, claimedBy: 1 } },
        ]);
      }

      await collection.insertMany([
        ...Array.from({ length: 1000 }, (_, index) =>
          JobFactory.build({ name: "work", priority: 100 + index, nextRunAt: minutesFromNow(60) }),
        ),
        ...JobFactory.buildList(101, { name: "work", nextRunAt: minutesFromNow(-1) }),
      ]);
      const discovery = vi.spyOn(observed, "aggregate");
      const claim = vi.spyOn(observed, "findOneAndUpdate");
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      monque.register("work", () => {
        monque.pause();
        started.resolve();
      });
      monque.start();
      await started.promise;
      await monque.stop();
      const call: readonly unknown[] = requireValue(claim.mock.calls[0]);
      const [query, update, options] = call;

      const command: Document = {
        findAndModify: collectionName,
        query,
        update,
        ...z.object({ sort: z.unknown() }).parse(options),
      };

      const claiming = readExplanation(
        await suite.db.command({ explain: command, verbosity: "executionStats" }),
      );

      const discovering = readExplanation(
        await collection.aggregate(discovery.mock.calls[0]?.[0]).explain("executionStats"),
      );

      expect(claiming.stats).toMatchObject({ executionStages: { nWouldModify: 1 } });
      // The jobs that are due, and no future one.
      expect(claiming.stats.totalKeysExamined).toBeLessThanOrEqual(1101);
      expect(claiming.stats.totalDocsExamined).toBeLessThanOrEqual(101);
      expect(discovering.stats.totalKeysExamined).toBeLessThan(50);
      expect(discovering.stats.totalDocsExamined).toBe(0);
    },
  );
});
