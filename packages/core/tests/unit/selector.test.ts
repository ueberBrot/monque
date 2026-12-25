import { fromAny } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { JobSelector } from "@/jobs";
import { buildCursorFilterQuery, buildSelectorQuery } from "@/scheduler";

const builders = [
  {
    name: "selector",
    build: buildSelectorQuery,
    limits: [
      { option: "createdBefore", field: "createdAt", operator: "$lt" },
      { option: "createdAfter", field: "createdAt", operator: "$gt" },
    ],
  },
  {
    name: "cursor filter",
    build: buildCursorFilterQuery,
    limits: [
      { option: "createdAtFrom", field: "createdAt", operator: "$gte" },
      { option: "createdAtTo", field: "createdAt", operator: "$lte" },
      { option: "updatedAtFrom", field: "updatedAt", operator: "$gte" },
      { option: "updatedAtTo", field: "updatedAt", operator: "$lte" },
      { option: "nextRunAtFrom", field: "nextRunAt", operator: "$gte" },
      { option: "nextRunAtTo", field: "nextRunAt", operator: "$lte" },
    ],
  },
] as const;

const statuses = Object.values(JobStatus);

const anyJob = fc.record(
  {
    name: fc.constant("work"),
    status: fc.oneof(fc.constantFrom(...statuses), fc.subarray(statuses)),
  },
  { requiredKeys: [] },
);

describe.each(builders)("query of a $name", ({ build, limits }) => {
  const anyLimits = fc.uniqueArray(
    fc.record({ limit: fc.constantFrom(...limits), date: fc.date({ noInvalidDate: true }) }),
    { selector: ({ limit }) => limit.option },
  );

  it("keeps every condition", async () => {
    await fc.assert(
      fc.property(anyJob, anyLimits, (job, chosen) => {
        const query = build({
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

  it("selects every job without a filter", () => {
    expect(build({})).toStrictEqual({});
  });
});

describe(buildSelectorQuery, () => {
  it.each(["name", "status", "createdBefore", "createdAfter"])(
    "rejects %s without a value instead of selecting every job",
    (key) => {
      const selector = fromAny<JobSelector, unknown>({ [key]: undefined });
      expect(() => buildSelectorQuery(selector)).toThrow(`Job filter "${key}" has no value`);
    },
  );

  it("rejects the date limits of a listing instead of selecting every job", () => {
    const selector = fromAny<JobSelector, unknown>({ createdAtFrom: undefined });
    expect(() => buildSelectorQuery(selector)).toThrow('Unknown job filter "createdAtFrom"');
  });

  it.each<{ key: string; selector: unknown }>([
    { key: "constructor", selector: { constructor: "work" } },
    { key: "olderThan", selector: Object.create({ __proto__: null, olderThan: 1 }) },
  ])("rejects the built-in or inherited key $key", ({ key, selector }) => {
    expect(() => buildSelectorQuery(fromAny<JobSelector, unknown>(selector))).toThrow(
      `Unknown job filter "${key}"`,
    );
  });

  it("rejects an instance of a class, whose getters are not visible as keys", () => {
    class OldJobs {
      readonly name = "work";

      get olderThan() {
        return this.name;
      }
    }

    const selector = fromAny<JobSelector, unknown>(new OldJobs());
    expect(() => buildSelectorQuery(selector)).toThrow("Job filter must be a plain object");
  });
});
