import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import type { Monque } from "@/scheduler";
import { minutesFromNow, useSchedulers } from "@test-utils/test-utils";
import { JobFactory } from "@tests/factories";

const queueName = "management";
const missingId = "000000000000000000000000";

const cancel = async (monque: Monque, id: string) => await monque.cancelJob(id);

const retry = async (monque: Monque, id: string) => await monque.retryJob(id);

const reschedule = async (monque: Monque, id: string) =>
  await monque.rescheduleJob(id, minutesFromNow(60));

describe("management of one job", () => {
  const suite = useSchedulers("management-api");

  it.each([
    { operation: "cancelJob", run: cancel, status: JobStatus.PROCESSING },
    { operation: "cancelJob", run: cancel, status: JobStatus.COMPLETED },
    { operation: "cancelJob", run: cancel, status: JobStatus.FAILED },
    { operation: "retryJob", run: retry, status: JobStatus.PENDING },
    { operation: "retryJob", run: retry, status: JobStatus.PROCESSING },
    { operation: "retryJob", run: retry, status: JobStatus.COMPLETED },
    { operation: "rescheduleJob", run: reschedule, status: JobStatus.PROCESSING },
    { operation: "rescheduleJob", run: reschedule, status: JobStatus.CANCELLED },
  ])("$operation rejects and keeps a $status job", async ({ run, status }) => {
    const { monque, collection } = await suite.create();
    const job = JobFactory.build({ name: queueName, status });
    await collection.insertOne(job);
    const stored = await collection.findOne({ _id: job._id });

    await expect(run(monque, job._id.toHexString())).rejects.toMatchObject({
      name: "JobStateError",
      jobId: job._id.toHexString(),
      currentStatus: status,
    });
    await expect(collection.findOne({ _id: job._id })).resolves.toStrictEqual(stored);
  });

  it("reports a job that does not exist", async () => {
    const { monque } = await suite.create();

    await expect(cancel(monque, missingId)).resolves.toBeNull();
    await expect(retry(monque, missingId)).resolves.toBeNull();
    await expect(reschedule(monque, missingId)).resolves.toBeNull();
    await expect(monque.deleteJob(missingId)).resolves.toBe(false);
  });

  it("cancels a pending job, and returns it when it is cancelled again", async () => {
    const { monque, collection } = await suite.create();
    const job = await monque.enqueue(queueName, { task: 1 });
    const id = job._id.toHexString();
    const cancelled = await monque.cancelJob(id);

    expect(cancelled).toMatchObject({ _id: job._id, status: JobStatus.CANCELLED });
    await expect(collection.findOne({ _id: job._id })).resolves.toStrictEqual(cancelled);
    await expect(monque.cancelJob(id)).resolves.toStrictEqual(cancelled);
  });

  it("makes a failed job due now without its failure when it is retried", async () => {
    const { monque, collection } = await suite.create();

    const job = JobFactory.build({
      name: queueName,
      status: JobStatus.FAILED,
      nextRunAt: minutesFromNow(60),
      failCount: 5,
      failReason: "Something went wrong",
    });

    await collection.insertOne(job);
    const before = Date.now();
    const retried = await monque.retryJob(job._id.toHexString());

    expect(retried).toMatchObject({ _id: job._id, status: JobStatus.PENDING, failCount: 0 });
    expect(retried).not.toHaveProperty("failReason");
    expect(retried?.nextRunAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(retried?.nextRunAt.getTime()).toBeLessThanOrEqual(Date.now());
    await expect(collection.findOne({ _id: job._id })).resolves.toStrictEqual(retried);
  });

  it("retries only the job with this ID", async () => {
    const { monque, collection } = await suite.create();
    const jobs = JobFactory.buildList(2, { status: JobStatus.FAILED });
    await collection.insertMany(jobs);
    const [other, job] = jobs;

    await expect(monque.retryJob(String(job?._id))).resolves.toMatchObject({ _id: job?._id });
    await expect(collection.find({ status: JobStatus.FAILED }).toArray()).resolves.toStrictEqual([
      other,
    ]);
  });

  it("does not retry a job whose unique key is in use", async () => {
    const { monque } = await suite.create();
    const first = await monque.enqueue(queueName, {}, { uniqueKey: "shared" });
    const jobId = first._id.toHexString();
    await monque.cancelJob(jobId);
    await monque.enqueue(queueName, {}, { uniqueKey: "shared" });

    await expect(monque.retryJob(jobId)).rejects.toMatchObject({
      jobId,
      name: "JobStateError",
      message: "Cannot retry job: another job holds the same unique key",
      currentStatus: JobStatus.CANCELLED,
      attemptedAction: "retry",
    });
    await expect(monque.getJob(jobId)).resolves.toMatchObject({ status: JobStatus.CANCELLED });
  });

  it("moves the run of a pending job", async () => {
    const { monque, collection } = await suite.create();
    const job = await monque.enqueue(queueName, { task: 5 });
    const runAt = minutesFromNow(60);
    const moved = await monque.rescheduleJob(job._id.toHexString(), runAt);

    expect(moved).toMatchObject({ _id: job._id, status: JobStatus.PENDING, nextRunAt: runAt });
    await expect(collection.findOne({ _id: job._id })).resolves.toStrictEqual(moved);
  });

  it.each(Object.values(JobStatus))("deletes a %s job", async (status) => {
    const { monque, collection } = await suite.create();
    const job = JobFactory.build({ name: queueName, status });
    await collection.insertOne(job);

    await expect(monque.deleteJob(job._id.toHexString())).resolves.toBe(true);
    await expect(collection.countDocuments()).resolves.toBe(0);
  });
});
