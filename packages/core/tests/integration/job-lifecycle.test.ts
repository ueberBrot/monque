import { setTimeout as pauseFor } from "node:timers/promises";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";
import type { Job, PersistedJob } from "@/jobs";
import type { MonqueOptions } from "@/scheduler";
import { minutesFromNow, useSchedulers, waitFor } from "@test-utils/test-utils.js";
import { JobFactory } from "@tests/factories";
import { anyMatcher } from "@tests/setup/matchers.js";

interface Run {
  outcome: string;
  options?: MonqueOptions;
  job: Partial<PersistedJob>;
  failure?: Error;
  event: Pick<MonqueEventMap["job:fail"], "willRetry"> | null;
  stored: Partial<PersistedJob>;
}

describe("job lifecycle", () => {
  const suite = useSchedulers("job-lifecycle");

  it.each<Run>([
    {
      outcome: "completes",
      job: { failCount: 1 },
      event: null,
      stored: { status: JobStatus.COMPLETED, failCount: 1 },
    },
    {
      outcome: "waits for the next run of its schedule",
      job: { failCount: 1, repeatInterval: "0 0 1 1 *" },
      event: null,
      stored: { status: JobStatus.PENDING, failCount: 0 },
    },
    {
      outcome: "waits for a retry",
      job: { failCount: 1 },
      failure: new Error("Handler failed"),
      event: { willRetry: true },
      stored: { status: JobStatus.PENDING, failCount: 2, failReason: "Handler failed" },
    },
    {
      outcome: "fails",
      options: { maxAttempts: 2 },
      job: { failCount: 1 },
      failure: new Error("Handler failed"),
      event: { willRetry: false },
      stored: { status: JobStatus.FAILED, failCount: 2, failReason: "Handler failed" },
    },
  ])("claims a job, and releases it when it $outcome", async (run) => {
    const { monque, collection } = await suite.create({
      ...run.options,
      schedulerInstanceId: "owner",
      pollInterval: 50,
    });

    const job = JobFactory.build({
      name: "work",
      data: { user: { id: 1 } },
      updatedAt: minutesFromNow(-1),
      ...run.job,
    });

    await collection.insertOne({ ...job, failReason: "Previous error" });
    const started = vi.fn<(job: Job) => void>();
    const completed = vi.fn<(payload: MonqueEventMap["job:complete"]) => void>();
    const failed = vi.fn<(payload: MonqueEventMap["job:fail"]) => void>();
    monque.on("job:start", started);
    monque.on("job:complete", completed);
    monque.on("job:fail", failed);
    let claimed: Job | null = null;

    monque.register("work", async () => {
      claimed = await collection.findOne({ _id: job._id });

      if (run.failure) {
        throw run.failure;
      }
    });
    monque.start();
    await waitFor(() => completed.mock.calls.length + failed.mock.calls.length > 0);
    await monque.stop();
    const stored = await collection.findOne({ _id: job._id });

    expect(started).toHaveBeenCalledExactlyOnceWith(claimed);
    expect(claimed).toMatchObject({ status: JobStatus.PROCESSING, claimedBy: "owner" });
    expect(stored).toStrictEqual({
      ...job,
      ...run.stored,
      heartbeatInterval: 30_000,
      nextRunAt: anyMatcher(Date),
      updatedAt: anyMatcher(Date),
    });
    expect(stored?.updatedAt.getTime()).toBeGreaterThan(job.updatedAt.getTime());
    expect({
      completed: completed.mock.calls.map(([payload]) => payload.job),
      failed: failed.mock.calls.map(([payload]) => payload),
    }).toStrictEqual(
      run.failure
        ? { completed: [], failed: [{ job: stored, error: run.failure, ...run.event }] }
        : { completed: [stored], failed: [] },
    );
  });

  it("claims only due jobs that are pending", async () => {
    const { monque, collection } = await suite.create({ pollInterval: 50 });

    const others = [
      ...Object.values(JobStatus)
        .filter((status) => status !== JobStatus.PENDING)
        .map((status) => JobFactory.build({ status, nextRunAt: minutesFromNow(-2) })),
      JobFactory.build({ nextRunAt: minutesFromNow(5) }),
    ].map((job) => ({ ...job, name: "work" }));

    const due = JobFactory.build({ name: "work", nextRunAt: minutesFromNow(-1) });
    await collection.insertMany([...others, due]);
    const stored = await collection.find({ _id: { $ne: due._id } }).toArray();
    const handler = vi.fn<(job: Job) => void>();
    monque.register("work", handler);
    monque.start();
    await waitFor(() => handler.mock.calls.length > 0);
    await pauseFor(150);
    await monque.stop();

    expect(handler.mock.calls.map(([job]) => job._id)).toStrictEqual([due._id]);
    await expect(collection.find({ _id: { $ne: due._id } }).toArray()).resolves.toStrictEqual(
      stored,
    );
  });

  it("waits twice as long before each retry, and spreads it by a quarter", async () => {
    const { monque, collection } = await suite.create({
      pollInterval: 50,
      baseRetryInterval: 100_000,
    });

    const jobs = [0, 1, 2].map((failCount) => JobFactory.build({ name: "work", failCount }));
    await collection.insertMany(jobs);
    const failed = vi.fn<() => void>();
    monque.on("job:fail", failed);
    monque.register("work", () => {
      throw new Error("Handler failed");
    });
    const before = Date.now();
    monque.start();
    await waitFor(() => failed.mock.calls.length === jobs.length);
    const after = Date.now();
    await monque.stop();
    const stored = await collection.find().sort({ failCount: 1 }).toArray();

    for (const [index, delay] of [200_000, 400_000, 800_000].entries()) {
      const nextRunAt = stored[index]?.nextRunAt.getTime();

      expect(nextRunAt).toBeGreaterThanOrEqual(before + delay * 0.75);
      expect(nextRunAt).toBeLessThanOrEqual(after + delay * 1.25);
    }
  });

  it("retries a job until it reaches maxAttempts, and keeps the last failure", async () => {
    const { monque, collection } = await suite.create({
      pollInterval: 50,
      maxAttempts: 3,
      baseRetryInterval: 10,
    });

    let attempts = 0;
    const willRetry: boolean[] = [];
    monque.on("job:fail", (payload) => {
      willRetry.push(payload.willRetry);
    });
    monque.register("work", () => {
      attempts += 1;
      throw new Error(`Failure ${attempts}`);
    });
    const { _id } = await monque.enqueue("work", {});
    monque.start();
    await waitFor(() => willRetry.includes(false), { timeout: 5000 });
    await monque.stop();

    expect(willRetry).toStrictEqual([true, true, false]);
    await expect(collection.findOne({ _id })).resolves.toMatchObject({
      status: JobStatus.FAILED,
      failCount: 3,
      failReason: "Failure 3",
    });
  });

  it("announces a change of one job once", async () => {
    const { monque } = await suite.create();
    const job = await monque.enqueue("work", {});
    const id = job._id.toHexString();
    const cancelled = vi.fn<(payload: MonqueEventMap["job:cancelled"]) => void>();
    const retried = vi.fn<(payload: MonqueEventMap["job:retried"]) => void>();
    const deleted = vi.fn<(payload: MonqueEventMap["job:deleted"]) => void>();
    monque.on("job:cancelled", cancelled);
    monque.on("job:retried", retried);
    monque.on("job:deleted", deleted);

    const cancelledJob = await monque.cancelJob(id);
    await monque.cancelJob(id);
    const retriedJob = await monque.retryJob(id);
    await monque.deleteJob(id);
    await monque.deleteJob(id);

    expect(cancelled).toHaveBeenCalledExactlyOnceWith({ job: cancelledJob });
    expect(retried).toHaveBeenCalledExactlyOnceWith({
      job: retriedJob,
      previousStatus: JobStatus.CANCELLED,
    });
    expect(deleted).toHaveBeenCalledExactlyOnceWith({ jobId: id });
  });

  it("calls a listener of once() for one event, and none after off()", async () => {
    const { monque } = await suite.create();
    const once = vi.fn<() => void>();
    const removed = vi.fn<() => void>();
    monque.once("jobs:deleted", once);
    monque.on("jobs:deleted", removed);

    await monque.enqueue("work", {});
    await monque.deleteJobs({});
    monque.off("jobs:deleted", removed);
    await monque.enqueue("work", {});
    await monque.deleteJobs({});

    expect(once).toHaveBeenCalledOnce();
    expect(removed).toHaveBeenCalledOnce();
  });
});
