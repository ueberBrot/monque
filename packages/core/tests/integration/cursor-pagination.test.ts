import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { CursorDirection, JobCursorSortDirection, JobCursorSortField, JobStatus } from "@/jobs";
import type { CursorOptions, CursorPage, JobCursorSort, PersistedJob } from "@/jobs";
import type { Monque } from "@/scheduler";
import { useSchedulers } from "@test-utils/test-utils";
import { JobFactory } from "@tests/factories";
import { requireValue } from "@tests/setup/require-value.js";

const readPages = async (monque: Monque, options: CursorOptions): Promise<CursorPage<number>[]> => {
  const page = await monque.getJobsWithCursor<number>(options);
  const more = options.direction ? page.hasPreviousPage : page.hasNextPage;

  return more && page.cursor !== null
    ? [page, ...(await readPages(monque, { ...options, cursor: page.cursor }))]
    : [page];
};

const chunk = (values: number[], size: number): number[][] =>
  Array.from({ length: Math.ceil(values.length / size) }, (_, index) =>
    values.slice(index * size, (index + 1) * size),
  );

const compareBy = (sort: JobCursorSort | undefined) => {
  const { by, direction } = sort ?? { by: JobCursorSortField.IDENTIFIER, direction: "asc" };
  const sign = direction === JobCursorSortDirection.ASC ? 1 : -1;

  return (left: PersistedJob<number>, right: PersistedJob<number>) => {
    const difference =
      by === JobCursorSortField.IDENTIFIER ? 0 : left[by].getTime() - right[by].getTime();

    return sign * (difference || left.data - right.data);
  };
};

describe("cursor pagination", () => {
  const suite = useSchedulers("pagination-api");

  it("visits each job once in the order of the sort, forward and back", async () => {
    const { monque, collection } = await suite.create({ skipIndexCreation: true });
    const day = fc.integer({ min: 1, max: 3 }).map((date) => new Date(2026, 0, date));

    await fc.assert(
      fc.property(
        fc.array(fc.record({ createdAt: day, updatedAt: day, nextRunAt: day }), {
          minLength: 1,
          maxLength: 16,
        }),
        fc.integer({ min: 1, max: 6 }),
        fc.option(
          fc.record({
            by: fc.constantFrom(...Object.values(JobCursorSortField)),
            direction: fc.constantFrom(...Object.values(JobCursorSortDirection)),
          }),
          { nil: undefined },
        ),
        async (dates, limit, sort) => {
          await collection.deleteMany({});
          const jobs = dates.map((date, data) => ({ ...JobFactory.build(date), data }));
          await collection.insertMany(jobs);
          const expected = jobs.toSorted(compareBy(sort)).map(({ data }) => data);
          const options = { limit, ...(sort && { sort }) };
          const pages = await readPages(monque, options);

          expect(pages.map((page) => page.jobs.map(({ data }) => data))).toStrictEqual(
            chunk(expected, limit),
          );
          expect(pages.map((page) => page.hasPreviousPage)).toStrictEqual(
            pages.map((_, index) => index > 0),
          );

          const back = await readPages(monque, {
            ...options,
            cursor: requireValue(pages.at(-1)?.cursor),
            direction: CursorDirection.BACKWARD,
          });

          expect(back.map((page) => page.jobs.map(({ data }) => data).toReversed())).toStrictEqual(
            expected.length === 1 ? [[]] : chunk(expected.slice(0, -1).toReversed(), limit),
          );
        },
      ),
      { numRuns: 30 },
    );
  }, 60_000);

  it("reads the jobs that match a filter, page by page", async () => {
    const { monque, collection } = await suite.create();
    await collection.insertMany(
      Array.from({ length: 10 }, (_, data) =>
        JobFactory.build({ data, status: data % 2 ? JobStatus.COMPLETED : JobStatus.PENDING }),
      ),
    );
    const pages = await readPages(monque, { limit: 3, filter: { status: JobStatus.COMPLETED } });

    expect(pages.map((page) => page.jobs.map(({ data }) => data))).toStrictEqual([
      [1, 3, 5],
      [7, 9],
    ]);
  });

  it("omits payloads from summaries, which share the cursors of full pages", async () => {
    const { monque, collection } = await suite.create();
    await collection.insertMany(JobFactory.buildList(5));
    const full = await monque.getJobsWithCursor({ limit: 2 });

    await expect(monque.getJobSummariesWithCursor({ limit: 2 })).resolves.toStrictEqual({
      ...full,
      jobs: full.jobs.map(({ data: _data, ...job }) => job),
    });
  });
});
