import { fromAny } from "@total-typescript/shoehorn";
import type { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { InvalidJobQueryError } from "@/index";
import type { CursorOptions, JobSelector, Monque } from "@/index";
import { useSchedulers } from "@test-utils/test-utils";
import { JobFactory } from "@tests/factories";
import { forEachSequential } from "@tests/setup/sequential.js";

const LISTINGS = ["listJobs", "listJobSummaries"] as const;
const STATISTICS = ["getQueueStats", "getQueueViewSummaries"] as const;
const CHANGES = ["cancelJobs", "retryJobs", "deleteJobs"] as const;

/** Filters that a caller without types can pass, and that MongoDB could read as "every job". */
const UNSAFE_FILTERS: readonly unknown[] = [
  null,
  false,
  "",
  [],
  { name: "" },
  { name: null },
  { name: { $ne: null } },
  { name: /alpha/u },
  { olderThan: undefined },
];

const UNSAFE_SELECTORS: readonly unknown[] = [
  { status: null },
  { status: { $ne: "processing" } },
  { status: ["pending", null] },
  { createdBefore: null },
  { createdBefore: { $gt: "" } },
  { createdAfter: new Date(Number.NaN) },
];

/** Orders that a caller without types can pass. The first one would reveal the order of payloads. */
const UNSAFE_OPTIONS: readonly unknown[] = [
  { sort: { by: "data.secret", direction: "asc" } },
  { sort: { by: ["createdAt"], direction: "asc" } },
  { sort: { by: "createdAt", direction: "up" } },
  { sort: { by: "createdAt" } },
  { sort: {} },
  { direction: "asc" },
  { status: "failed" },
];

describe("query validation", () => {
  const suite = useSchedulers("query-validation");

  const createJobs = async () => {
    const { monque, collection } = await suite.create();
    const jobs = [JobFactory.build({ name: "alpha" }), JobFactory.build({ status: "failed" })];
    await collection.insertMany(jobs);

    return { monque, collection, jobs };
  };

  /** The filters that a method does not reject. */
  const findAccepted = async (
    filters: readonly unknown[],
    run: (monque: Monque, filter: JobSelector) => Promise<object>,
  ) => {
    const { monque } = await createJobs();
    const accepted: unknown[] = [];

    await forEachSequential(filters, async (filter) => {
      const [result] = await Promise.allSettled([
        run(monque, fromAny<JobSelector, unknown>(filter)),
      ]);

      if (result.status === "fulfilled" || !(result.reason instanceof InvalidJobQueryError)) {
        accepted.push(filter);
      }
    });

    return accepted;
  };

  it.each(STATISTICS)("%s rejects a filter that could select every job", async (method) => {
    const accepted = await findAccepted(
      UNSAFE_FILTERS,
      async (monque, filter) => await monque[method](filter),
    );

    expect(accepted).toStrictEqual([]);
  });

  it.each(LISTINGS)("%s rejects a filter that could select every job", async (method) => {
    const accepted = await findAccepted(
      [...UNSAFE_FILTERS, ...UNSAFE_SELECTORS],
      async (monque, filter) => await monque[method]({ filter }),
    );

    expect(accepted).toStrictEqual([]);
  });

  it.each(LISTINGS)("%s rejects an unknown option", async (method) => {
    const accepted = await findAccepted(
      UNSAFE_OPTIONS,
      async (monque, options) => await monque[method](fromAny<CursorOptions, unknown>(options)),
    );

    expect(accepted).toStrictEqual([]);
  });

  it.each(CHANGES)("%s rejects a filter that could select every job", async (method) => {
    const accepted = await findAccepted(
      [...UNSAFE_FILTERS, ...UNSAFE_SELECTORS],
      async (monque, filter) => await monque[method](filter),
    );

    expect(accepted).toStrictEqual([]);
  });

  it("selects no job with an empty list of statuses", async () => {
    const { monque, collection, jobs } = await createJobs();
    const filter = { status: [] };

    await expect(monque.listJobs({ filter })).resolves.toMatchObject({ jobs: [] });
    await forEachSequential(CHANGES, async (method) => {
      await expect(monque[method](filter)).resolves.toStrictEqual({ count: 0, errors: [] });
    });
    await expect(collection.find().toArray()).resolves.toStrictEqual(jobs);
  });

  it("does not read an operator as the ID of a job", async () => {
    const { monque } = await createJobs();

    await expect(
      monque.getJob(fromAny<ObjectId, unknown>(JSON.parse('{"$ne":null}'))),
    ).resolves.toBeNull();
  });
});
