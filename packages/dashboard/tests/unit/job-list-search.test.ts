import { JobListQueryDtoSchema, JobStatusDtoSchema } from "@monque/management/contract";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { parseJobsRouteSearch, toJobListQueryInput } from "@/features/jobs/job-list-search";

const instants = fc
  .date({
    min: new Date("0001-01-01T00:00:00Z"),
    max: new Date("9999-12-31T00:00:00Z"),
    noInvalidDate: true,
  })
  .map((date) => date.toISOString());

const statuses = fc.subarray([...JobStatusDtoSchema.options]);

const searchValues = fc.oneof(
  fc.jsonValue(),
  fc.string(),
  fc.integer(),
  instants,
  statuses,
  fc.constantFrom("nextRunAt", "asc", "failed"),
);

const searches = fc.dictionary(
  fc.constantFrom(...Object.keys(JobListQueryDtoSchema.shape), "unknown"),
  searchValues,
);

describe(parseJobsRouteSearch, () => {
  it("turns every URL into a query that the Management API accepts", async () => {
    await fc.assert(
      fc.property(searches, (search) => {
        const query = toJobListQueryInput(parseJobsRouteSearch(search));

        expect(JobListQueryDtoSchema.safeParse(query).error).toBeUndefined();
        expect(Number(query.limit)).toBeLessThanOrEqual(100);
      }),
    );
  });

  it("does not change a search that it returned", async () => {
    await fc.assert(
      fc.property(searches, (search) => {
        const parsed = parseJobsRouteSearch(search);

        expect(parseJobsRouteSearch(parsed)).toStrictEqual(parsed);
      }),
    );
  });

  it.each<Record<string, string | number>>([{}, { limit: "25abc" }, { limit: 0 }, { limit: 2.5 }])(
    "uses the default page size for %j",
    (search) => {
      expect(parseJobsRouteSearch(search).limit).toBe(50);
    },
  );

  it("keeps valid filters", async () => {
    await fc.assert(
      fc.property(
        fc.record(
          {
            cursor: fc.stringMatching(/^\w+$/u),
            limit: fc.integer({ min: 1, max: 100 }),
            name: fc.string({ minLength: 1 }),
            status: statuses,
            createdAtFrom: instants,
            createdAtTo: instants,
            updatedAtFrom: instants,
            updatedAtTo: instants,
            nextRunAtFrom: instants,
            nextRunAtTo: instants,
            sortBy: fc.constantFrom("identifier", "createdAt", "updatedAt", "nextRunAt"),
            sortDirection: fc.constantFrom("asc", "desc"),
          },
          { noNullPrototype: true },
        ),
        (search) => {
          expect(parseJobsRouteSearch(search)).toStrictEqual(search);
        },
      ),
    );
  });
});
