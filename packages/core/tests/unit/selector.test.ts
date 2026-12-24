import { fromAny } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { JobSelector } from "@/jobs";
import { buildSelectorQuery } from "@/scheduler";

const limits = [
  { option: "olderThan", field: "createdAt", operator: "$lt" },
  { option: "newerThan", field: "createdAt", operator: "$gt" },
  { option: "createdAtFrom", field: "createdAt", operator: "$gte" },
  { option: "createdAtTo", field: "createdAt", operator: "$lte" },
  { option: "updatedAtFrom", field: "updatedAt", operator: "$gte" },
  { option: "updatedAtTo", field: "updatedAt", operator: "$lte" },
  { option: "nextRunAtFrom", field: "nextRunAt", operator: "$gte" },
  { option: "nextRunAtTo", field: "nextRunAt", operator: "$lte" },
] as const;

const statuses = Object.values(JobStatus);

const anyLimits = fc.uniqueArray(
  fc.record({ limit: fc.constantFrom(...limits), date: fc.date({ noInvalidDate: true }) }),
  { selector: ({ limit }) => limit.option },
);

describe(buildSelectorQuery, () => {
  it("turns each date into one condition of its field", async () => {
    await fc.assert(
      fc.property(anyLimits, (chosen) => {
        const query = buildSelectorQuery(
          Object.fromEntries(chosen.map(({ limit, date }) => [limit.option, date])),
        );

        const expected: Record<string, Record<string, Date>> = {};

        for (const { limit, date } of chosen) {
          expected[limit.field] = { ...expected[limit.field], [limit.operator]: date };
        }

        expect(query).toStrictEqual(expected);
      }),
    );
  });

  it("selects a name, and one status or any of several", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...statuses), fc.subarray(statuses), (status, several) => {
        expect(buildSelectorQuery({ name: "work", status })).toStrictEqual({
          status,
          name: "work",
        });
        expect(buildSelectorQuery({ status: several })).toStrictEqual({ status: { $in: several } });
      }),
    );
  });

  it("selects every job without a filter, but none if a limit has no date", () => {
    expect(buildSelectorQuery({})).toStrictEqual({});
    const filter = fromAny<JobSelector, unknown>({ olderThan: undefined });
    expect(buildSelectorQuery(filter)).toStrictEqual({ createdAt: {} });
  });
});
