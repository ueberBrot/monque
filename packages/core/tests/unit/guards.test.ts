import { fromAny } from "@total-typescript/shoehorn";
import { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { isPersistedJob, isRecurringJob, isValidJobStatus } from "@/jobs";
import type { Job } from "@/jobs";

type StoredFields = Record<string, ObjectId | string | null>;

const jobWith = (fields: StoredFields) => fromAny<Job, unknown>(fields);

describe("job guards", () => {
  it("a job with an ID is persisted", () => {
    expect(isPersistedJob(jobWith({ _id: new ObjectId() }))).toBe(true);
    expect(isPersistedJob(jobWith({}))).toBe(false);
    expect(isPersistedJob(jobWith({ _id: null }))).toBe(false);
  });

  it("a job with a cron expression is recurring", () => {
    expect(isRecurringJob(jobWith({ repeatInterval: "0 * * * *" }))).toBe(true);
    expect(isRecurringJob(jobWith({ repeatInterval: "" }))).toBe(false);
    expect(isRecurringJob(jobWith({}))).toBe(false);
    expect(isRecurringJob(jobWith({ repeatInterval: null }))).toBe(false);
  });

  it("knows the five statuses and nothing else", () => {
    const statuses = ["pending", "processing", "completed", "failed", "cancelled"];
    const values = [...statuses, "PENDING", "", 1, null, undefined, {}, ["pending"]];
    expect(values.filter(isValidJobStatus)).toStrictEqual(statuses);
  });
});
