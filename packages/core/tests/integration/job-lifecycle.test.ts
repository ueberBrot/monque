import { describe, expect, it, vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";
import type { Job, PersistedJob } from "@/jobs";
import type { MonqueOptions } from "@/scheduler";
import { NonRetryableError, PayloadTooLargeError } from "@/shared";
import { minutesFromNow, useSchedulers, waitFor } from "@test-utils/test-utils.js";
import { JobFactory } from "@tests/factories";
import { anyMatcher } from "@tests/setup/matchers.js";
import { rejectionOf } from "@tests/setup/rejection.js";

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
      outcome: "waits for the next run of a schedule that only earlier versions accept",
      job: { repeatInterval: "0 0 0 1 1 *" },
      event: null,
      stored: { status: JobStatus.PENDING, failCount: 0 },
    },
    {
      outcome: "waits for a retry, although another library uses the name NonRetryableError",
      job: { failCount: 1 },
      failure: Object.assign(new Error("Handler failed"), { name: "NonRetryableError" }),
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
    {
      outcome: "fails for good, although it is recurring",
      job: { repeatInterval: "0 0 1 1 *", timezone: "Europe/Berlin" },
      failure: new NonRetryableError("Account deleted"),
      event: { willRetry: false },
      stored: { status: JobStatus.FAILED, failCount: 1, failReason: "Account deleted" },
    },
  ])("claims a job, and releases it when it $outcome", async (run) => {
    const { monque, collection } = await suite.create({
      ...run.options,
      schedulerInstanceId: "owner",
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
    const { monque, collection } = await suite.create({ defaultWorkerConcurrency: 1 });

    const others = [
      ...Object.values(JobStatus)
        .filter((status) => status !== JobStatus.PENDING)
        .map((status) => JobFactory.build({ status, name: "work" })),
      JobFactory.build({ name: "work", nextRunAt: minutesFromNow(5) }),
      JobFactory.build({ name: "other" }),
    ];

    // The scheduler would claim each of the others first, because their priority is higher.
    const due = JobFactory.build({ name: "work", priority: -1 });
    await collection.insertMany([...others, due]);
    const received: Job[] = [];
    monque.register("work", (job) => {
      received.push(job);
    });
    monque.start();
    await waitFor(() => received.length > 0);
    await monque.stop();

    expect(received.map(({ _id }) => _id)).toStrictEqual([due._id]);
    await expect(collection.find({ _id: { $ne: due._id } }).toArray()).resolves.toStrictEqual(
      others,
    );
  });

  it("uses the retry options of the worker that ran the job, also after a replacement", async () => {
    const { monque } = await suite.create({ maxAttempts: 1, baseRetryInterval: 60_000 });
    const failed = Promise.withResolvers<MonqueEventMap["job:fail"]>();
    monque.once("job:fail", failed.resolve);
    monque.register(
      "work",
      () => {
        monque.register("work", () => {}, { replace: true });
        throw new Error("Handler failed");
      },
      { maxAttempts: 2, baseRetryInterval: 5000, maxBackoffDelay: 1000 },
    );
    await monque.enqueue("work", {});
    monque.start();
    const { job, willRetry } = await failed.promise;
    const delay = job.nextRunAt.getTime() - job.updatedAt.getTime();

    expect(willRetry).toBe(true);
    expect(delay).toBeGreaterThanOrEqual(750);
    expect(delay).toBeLessThanOrEqual(1000);
  });

  it("runs the largest payload, and stores its failure with a shortened error message", async () => {
    const { monque, collection } = await suite.create({ maxAttempts: 1 });
    const tooLarge = "x".repeat(16 * 1024 * 1024 - 1000);

    const rejection = await rejectionOf(monque.enqueue("work", tooLarge));

    if (!(rejection instanceof PayloadTooLargeError)) {
      throw rejection;
    }

    const { actualSize, maxSize } = rejection;
    const failed = vi.fn<(payload: MonqueEventMap["job:fail"]) => void>();
    monque.on("job:fail", failed);
    monque.register<string>("work", ({ data }) => {
      throw new Error(data);
    });
    await monque.enqueue("work", tooLarge.slice(actualSize - maxSize));
    monque.start();
    await waitFor(() => failed.mock.calls.length > 0);

    await expect(collection.findOne({}, { projection: { data: 0 } })).resolves.toMatchObject({
      status: JobStatus.FAILED,
      failReason: "x".repeat(10_000),
    });
  });
});
