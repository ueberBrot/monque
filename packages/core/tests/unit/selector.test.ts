import { fromAny } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { JobSelector } from "@/jobs";
import { buildCursorFilterQuery, parseSelector } from "@/scheduler/job-filter.js";

const builders = [
  {
    name: "selector",
    build: (selector: JobSelector) => parseSelector(selector).query,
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
});

describe(parseSelector, () => {
  it.each(["name", "status", "createdBefore", "createdAfter"])(
    "rejects %s without a value instead of selecting every job",
    (key) => {
      const selector = fromAny<JobSelector, unknown>({ [key]: undefined });
      expect(() => parseSelector(selector)).toThrow(`Job filter "${key}" has no value`);
    },
  );

  it("rejects the date limits of a listing instead of selecting every job", () => {
    const selector = fromAny<JobSelector, unknown>({ createdAtFrom: undefined });
    expect(() => parseSelector(selector)).toThrow('Unknown job filter "createdAtFrom"');
  });

  it("does not change when the caller changes the selector later", () => {
    const createdBefore = new Date(1);
    const status: JobStatus[] = ["failed"];
    const parsed = parseSelector({ createdBefore, status });
    createdBefore.setTime(2);
    status.push("pending");
    expect(parsed).toStrictEqual({
      name: undefined,
      statuses: ["failed"],
      query: { status: { $in: ["failed"] }, createdAt: { $lt: new Date(1) } },
    });
  });

  it("rejects a built-in key", () => {
    const selector = fromAny<JobSelector, unknown>({ constructor: "work" });
    expect(() => parseSelector(selector)).toThrow('Unknown job filter "constructor"');
  });

  it("rejects arrays, and objects that can hide a key in their prototype", () => {
    class OldJobs {
      readonly limit = new Date(0);

      get olderThan() {
        return this.limit;
      }
    }

    const prototype: unknown = Object.create(null, { olderThan: { value: new Date(0) } });

    for (const selector of [[], new OldJobs(), Object.create(fromAny(prototype))]) {
      expect(() => parseSelector(fromAny<JobSelector, unknown>(selector))).toThrow(
        "Job filter must be a plain object",
      );
    }
  });

  it("accepts an object without a prototype", () => {
    const selector = fromAny<JobSelector, unknown>({ __proto__: null, name: "work" });
    expect(parseSelector(selector)).toMatchObject({ name: "work", query: { name: "work" } });
  });
});
