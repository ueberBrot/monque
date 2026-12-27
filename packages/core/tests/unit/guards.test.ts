import { fromAny } from "@total-typescript/shoehorn";
import { describe, expect, it } from "vite-plus/test";

import { isJobOf, isRecurringJob, isValidJobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import { defineJob } from "@/scheduler";

type StoredFields = Record<string, string | null>;

const jobWith = (fields: StoredFields) => fromAny<Job, unknown>(fields);

describe("job guards", () => {
  it("a job belongs to the definition with its name", () => {
    const job = jobWith({ name: "send-email" });
    expect(isJobOf(job, defineJob("send-email"))).toBe(true);
    expect(isJobOf(job, defineJob("send"))).toBe(false);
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
