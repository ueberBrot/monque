import { fromAny } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { JobSelector } from "@/jobs";
import { buildSelectorQuery } from "@/scheduler";

const limits = [
  { option: "createdBefore", field: "createdAt", operator: "$lt" },
  { option: "createdAfter", field: "createdAt", operator: "$gt" },
  { option: "createdAtFrom", field: "createdAt", operator: "$gte" },
  { option: "createdAtTo", field: "createdAt", operator: "$lte" },
  { option: "updatedAtFrom", field: "updatedAt", operator: "$gte" },
  { option: "updatedAtTo", field: "updatedAt", operator: "$lte" },
  { option: "nextRunAtFrom", field: "nextRunAt", operator: "$gte" },
  { option: "nextRunAtTo", field: "nextRunAt", operator: "$lte" },
] as const;

const statuses = Object.values(JobStatus);

const anyJob = fc.record(
  {
    name: fc.constant("work"),
    status: fc.oneof(fc.constantFrom(...statuses), fc.subarray(statuses)),
  },
  { requiredKeys: [] },
);

const anyLimits = fc.uniqueArray(
  fc.record({ limit: fc.constantFrom(...limits), date: fc.date({ noInvalidDate: true }) }),
  { selector: ({ limit }) => limit.option },
);

describe(buildSelectorQuery, () => {
  it("keeps every condition of a filter with a name, statuses and dates", async () => {
    await fc.assert(
      fc.property(anyJob, anyLimits, (job, chosen) => {
        const query = buildSelectorQuery({
          ...job,
          ...Object.fromEntries(chosen.map(({ limit, date }) => [limit.option, date])),
        });

        const dates: Record<string, Record<string, Date>> = {};

        for (const { limit, date } of chosen) {
          dates[limit.field] = { ...dates[limit.field], [limit.operator]: date };
        }

        const { status } = job;
        const expected = { ...job, ...dates };

        expect(query).toStrictEqual(
          Array.isArray(status) ? { ...expected, status: { $in: status } } : expected,
        );
      }),
    );
  });

  it("selects every job without a filter, but none if a limit has no date", () => {
    expect(buildSelectorQuery({})).toStrictEqual({});
    const filter = fromAny<JobSelector, unknown>({ createdBefore: undefined });
    expect(buildSelectorQuery(filter)).toStrictEqual({ createdAt: {} });
  });

  it("rejects an unknown key instead of selecting every job", () => {
    const filter = fromAny<JobSelector, unknown>({ olderThan: new Date() });
    expect(() => buildSelectorQuery(filter)).toThrow('Unknown job filter "olderThan"');
  });
});
