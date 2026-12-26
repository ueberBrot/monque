import * as fc from "fast-check";
import { Long } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { CursorDirection, JobCursorSortDirection, JobCursorSortField, JobStatus } from "@/jobs";
import type { CursorOptions, CursorPage, JobCursorSort } from "@/jobs";
import type { Monque } from "@/scheduler";
import { InvalidCursorError } from "@/shared";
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

/** A place in MongoDB's order, and the expression that stores a value with this place. */
interface SortDate {
  readonly place: number;
  readonly stored: string | { readonly $toDate: Long } | null;
}

const SORT_DATES: readonly SortDate[] = [
  { place: -Infinity, stored: "$$REMOVE" },
  { place: -Infinity, stored: null },
  // JavaScript cannot represent the first two dates and the last two.
  ...[-9e15, -9e15 + 1, Date.UTC(1960), Date.UTC(2026), 9e15, 9e15 + 1].map((time) => ({
    place: time,
    stored: { $toDate: Long.fromNumber(time) },
  })),
];

interface ListedJob {
  readonly data: number;
  readonly dates: Readonly<Record<"createdAt" | "updatedAt" | "nextRunAt", SortDate>>;
}

const compareBy = (sort: JobCursorSort | undefined) => {
  const { by, direction } = sort ?? { by: JobCursorSortField.IDENTIFIER, direction: "asc" };
  const sign = direction === JobCursorSortDirection.ASC ? 1 : -1;

  return (left: ListedJob, right: ListedJob) => {
    const difference =
      by === JobCursorSortField.IDENTIFIER ? 0 : left.dates[by].place - right.dates[by].place;

    return sign * (difference || left.data - right.data);
  };
};

describe("cursor pagination", () => {
  const suite = useSchedulers("pagination-api");

  it("visits each job once in the order of the sort, forward and back", async () => {
    const { monque, collection } = await suite.create({ skipIndexCreation: true });
    const date = fc.constantFrom(...SORT_DATES);

    await fc.assert(
      fc.property(
        fc.array(fc.record({ createdAt: date, updatedAt: date, nextRunAt: date }), {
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
        async (records, limit, sort) => {
          await collection.deleteMany({});
          const jobs = records.map((dates, data) => ({ data, dates }));
          await collection.insertMany(jobs.map(({ data }) => JobFactory.build({ data })));
          await collection.bulkWrite(
            jobs.map(({ data, dates: { createdAt, updatedAt, nextRunAt } }) => ({
              updateOne: {
                filter: { data },
                update: [
                  {
                    $set: {
                      createdAt: createdAt.stored,
                      updatedAt: updatedAt.stored,
                      nextRunAt: nextRunAt.stored,
                    },
                  },
                ],
              },
            })),
          );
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

  it("rejects the cursor of a job whose sort date is a string of digits", async () => {
    const { monque, collection } = await suite.create({ skipIndexCreation: true });
    await collection.insertMany(JobFactory.buildList(2));
    await collection.updateMany({}, [{ $set: { nextRunAt: "1700000000000" } }]);
    const sort = { by: "nextRunAt", direction: "desc" } as const;
    const { cursor, hasNextPage } = await monque.getJobsWithCursor({ limit: 1, sort });

    expect(hasNextPage).toBe(true);
    await expect(monque.getJobsWithCursor({ limit: 1, sort, cursor })).rejects.toBeInstanceOf(
      InvalidCursorError,
    );
  });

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
