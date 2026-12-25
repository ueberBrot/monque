import type { CursorOptions, JobSelector } from "@monque/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import { JobStatusDtoSchema } from "@/schemas";
import {
  createManagementMonque,
  handleManagementGet,
  handleManagementPost,
} from "@tests/unit/management-test-utils";

const instants = fc.date({
  min: new Date("0001-01-01T00:00:00Z"),
  max: new Date("9999-12-31T23:59:59.999Z"),
  noInvalidDate: true,
});

const names = fc.string({ minLength: 1 });
const statuses = fc.uniqueArray(fc.constantFrom(...JobStatusDtoSchema.options), { minLength: 1 });

const jobFilters = fc.record(
  {
    name: names,
    status: statuses,
    createdAtFrom: instants,
    createdAtTo: instants,
    updatedAtFrom: instants,
    updatedAtTo: instants,
    nextRunAtFrom: instants,
    nextRunAtTo: instants,
  },
  { requiredKeys: [], noNullPrototype: true },
);

const jobListOptions = fc.record(
  {
    cursor: names,
    limit: fc.integer({ min: 1, max: 1000 }),
    sortBy: fc.constantFrom("identifier", "createdAt", "updatedAt", "nextRunAt"),
    sortDirection: fc.constantFrom("asc", "desc"),
  },
  { requiredKeys: [], noNullPrototype: true },
);

describe("request mapping", () => {
  it("maps every job list query to the cursor options of the scheduler", async () => {
    let received: CursorOptions | undefined;

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJobsWithCursor: async (options) => {
          received = options;

          return await Promise.resolve({
            jobs: [],
            cursor: null,
            hasNextPage: false,
            hasPreviousPage: false,
          });
        },
      }),
    });

    await fc.assert(
      fc.property(jobFilters, jobListOptions, async (filter, options) => {
        const query = new URLSearchParams();

        for (const [key, value] of Object.entries({ ...filter, ...options })) {
          for (const entry of [value].flat()) {
            query.append(key, entry instanceof Date ? entry.toISOString() : String(entry));
          }
        }

        const response = await handleManagementGet(surface, `/api/v1/jobs?${query.toString()}`);
        const { cursor, limit = 50, sortBy = "createdAt", sortDirection = "desc" } = options;

        const expected: CursorOptions = {
          limit: Math.min(limit, 100),
          sort: { by: sortBy, direction: sortDirection },
        };

        if (cursor !== undefined) {
          expected.cursor = cursor;
        }

        if (Object.keys(filter).length > 0) {
          expected.filter = { ...filter };
          const [status, ...others] = filter.status ?? [];

          if (status !== undefined && others.length === 0) {
            expected.filter.status = status;
          }
        }

        expect(response.status).toBe(200);
        expect(received).toStrictEqual(expected);
      }),
    );
  });

  it("passes every bulk selector to authorization and to the scheduler", async () => {
    const received: (JobSelector | undefined)[] = [];

    const surface = createManagementSurface({
      monque: createManagementMonque({
        cancelJobs: async (selector) => {
          received.push(selector);

          return await Promise.resolve({ count: 0, errors: [] });
        },
      }),
      authorize: ({ selector }) => {
        received.push(selector);

        return true;
      },
    });

    await fc.assert(
      fc.property(
        fc
          .record(
            {
              name: names,
              status: fc.oneof(fc.constantFrom(...JobStatusDtoSchema.options), statuses),
              createdBefore: instants,
              createdAfter: instants,
            },
            { requiredKeys: [], noNullPrototype: true },
          )
          .filter((selector) => Object.keys(selector).length > 0),
        async (selector) => {
          received.length = 0;

          const response = await handleManagementPost(
            surface,
            "/api/v1/jobs/actions/cancel",
            selector,
          );

          expect(response.status).toBe(200);
          expect(received).toStrictEqual([selector, selector]);
        },
      ),
    );
  });
});
