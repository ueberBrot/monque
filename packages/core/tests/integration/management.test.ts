import { fromAny } from "@total-typescript/shoehorn";
import { Collection } from "mongodb";
import type { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";
import type { Monque } from "@/scheduler";
import { InvalidJobPriorityError } from "@/shared";
import { minutesFromNow, useSchedulers } from "@test-utils/test-utils";
import { JobFactory, JobFactoryHelpers } from "@tests/factories";
import { anyMatcher } from "@tests/setup/matchers.js";

const cancel = async (monque: Monque, id: ObjectId | string) => await monque.cancelJob(id);

const retry = async (monque: Monque, id: ObjectId | string) => await monque.retryJob(id);

const RUN_AT = minutesFromNow(60);

const reschedule = async (monque: Monque, id: ObjectId | string) =>
  await monque.rescheduleJob(id, RUN_AT);

const setPriority = async (monque: Monque, id: ObjectId | string) =>
  await monque.setJobPriority(id, -7);

const { PENDING, PROCESSING, COMPLETED, FAILED, CANCELLED } = JobStatus;

describe("management of one job", () => {
  const suite = useSchedulers("management-api");

  it.each([
    { operation: "cancelJob", run: cancel, statuses: [PROCESSING, COMPLETED, FAILED] },
    { operation: "retryJob", run: retry, statuses: [PENDING, PROCESSING, COMPLETED] },
    {
      operation: "rescheduleJob",
      run: reschedule,
      statuses: [PROCESSING, COMPLETED, FAILED, CANCELLED],
    },
    {
      operation: "setJobPriority",
      run: setPriority,
      statuses: [PROCESSING, COMPLETED, FAILED, CANCELLED],
    },
  ])("$operation rejects and keeps a job in the status $statuses", async ({ run, statuses }) => {
    const { monque, collection } = await suite.create();
    const jobs = statuses.map((status) => JobFactory.build({ status }));
    await collection.insertMany(jobs);

    await Promise.all(
      jobs.map(async ({ _id, status }) => {
        await expect(run(monque, _id.toHexString())).rejects.toMatchObject({
          name: "JobStateError",
          jobId: _id.toHexString(),
          currentStatus: status,
        });
      }),
    );
    await expect(collection.find().toArray()).resolves.toStrictEqual(jobs);
  });

  it.each([
    { operation: "cancelJob", verb: "cancel", run: cancel, status: PENDING },
    { operation: "retryJob", verb: "retry", run: retry, status: FAILED },
    { operation: "rescheduleJob", verb: "reschedule", run: reschedule, status: PENDING },
    { operation: "setJobPriority", verb: "change priority of", run: setPriority, status: PENDING },
  ])(
    "$operation keeps a job that a scheduler claims just before",
    async ({ verb, run, status }) => {
      const { monque, collection } = await suite.create();
      const job = JobFactory.build({ status });
      await collection.insertOne(job);
      const write = vi.spyOn(Collection.prototype, "findOneAndUpdate");
      write.mockImplementationOnce(async function claimFirst(this: Collection, ...args) {
        write.mockRestore();
        await collection.updateOne({ _id: job._id }, { $set: { status: PROCESSING } });

        return await this.findOneAndUpdate(...args);
      });

      await expect(run(monque, job._id.toHexString())).rejects.toMatchObject({
        name: "JobStateError",
        message: `Cannot ${verb} job in status 'processing'`,
        currentStatus: PROCESSING,
      });
      await expect(collection.findOne()).resolves.toStrictEqual({ ...job, status: PROCESSING });
    },
  );

  it.each([
    { operation: "cancelJob", run: cancel, change: { status: CANCELLED } },
    { operation: "rescheduleJob", run: reschedule, change: { nextRunAt: RUN_AT } },
    { operation: "setJobPriority", run: setPriority, change: { priority: -7 } },
  ])("$operation changes nothing else in the job", async ({ run, change }) => {
    const { monque, collection } = await suite.create();

    const job = JobFactory.build({
      uniqueKey: "key",
      priority: 2,
      failCount: 2,
      failReason: "Failed before",
      updatedAt: minutesFromNow(-1),
    });

    const other = JobFactory.build();
    await collection.insertMany([other, job]);
    const changed = await run(monque, job._id);

    expect(changed).toStrictEqual({ ...job, ...change, updatedAt: anyMatcher(Date) });
    expect(changed?.updatedAt.getTime()).toBeGreaterThan(job.updatedAt.getTime());
    await expect(collection.find().toArray()).resolves.toStrictEqual([other, changed]);
  });

  it.each([0.5, undefined])("rejects the priority %s and keeps the job", async (priority) => {
    const { monque, collection } = await suite.create();
    const job = JobFactory.build();
    await collection.insertOne(job);
    const change = monque.setJobPriority(job._id.toHexString(), fromAny(priority));
    await expect(change).rejects.toThrow(InvalidJobPriorityError);
    await expect(collection.findOne()).resolves.toStrictEqual(job);
  });

  it("makes a failed job due now without its failure and its old claim when it is retried", async () => {
    const { monque, collection } = await suite.create();

    const { failReason: _failReason, ...job } = JobFactoryHelpers.failed({
      nextRunAt: minutesFromNow(60),
      priority: 3,
    });

    const old = new Date(0);

    const claim = {
      claimId: "old",
      claimedBy: "old",
      lockedAt: old,
      lastHeartbeat: old,
      leaseExpiresAt: old,
    };

    const other = JobFactoryHelpers.failed();
    await collection.insertMany([
      other,
      { ...job, ...claim, failReason: "Failed", updatedAt: old },
    ]);
    const before = Date.now();
    const retried = await monque.retryJob(job._id.toHexString());

    expect(retried).toStrictEqual({
      ...job,
      status: PENDING,
      failCount: 0,
      nextRunAt: anyMatcher(Date),
      updatedAt: anyMatcher(Date),
    });
    expect(retried?.nextRunAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(retried?.nextRunAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(retried?.updatedAt).toStrictEqual(retried?.nextRunAt);
    await expect(collection.find().toArray()).resolves.toStrictEqual([other, retried]);
  });

  it("does not retry a job whose unique key is in use", async () => {
    const { monque } = await suite.create();
    const first = await monque.enqueue("work", {}, { uniqueKey: "shared" });
    const jobId = first._id.toHexString();
    await monque.cancelJob(jobId);
    await monque.enqueue("work", {}, { uniqueKey: "shared" });

    await expect(monque.retryJob(jobId)).rejects.toMatchObject({
      jobId,
      name: "JobStateError",
      message: "Cannot retry job: another job holds the same unique key",
      currentStatus: CANCELLED,
      attemptedAction: "retry",
    });
    await expect(monque.getJob(jobId)).resolves.toMatchObject({ status: CANCELLED });
  });

  it("deletes a job in every status, but no other job", async () => {
    const { monque, collection } = await suite.create();
    const jobs = Object.values(JobStatus).map((status) => JobFactory.build({ status }));
    const other = JobFactory.build();
    await collection.insertMany([...jobs, other]);

    await expect(
      Promise.all(jobs.map(async ({ _id }) => await monque.deleteJob(_id.toHexString()))),
    ).resolves.toStrictEqual(jobs.map(() => true));
    await expect(collection.find().toArray()).resolves.toStrictEqual([other]);
  });

  it("keeps a job that no longer has the status of the deletion", async () => {
    const { monque, collection } = await suite.create();
    const job = JobFactory.build({ status: PROCESSING });
    await collection.insertOne(job);
    const jobId = job._id.toHexString();

    await expect(monque.deleteJob(jobId, { status: FAILED })).rejects.toMatchObject({
      name: "JobStateError",
      message: "Cannot delete job in status 'processing'",
      attemptedAction: "delete",
    });
    await expect(monque.deleteJob(job._id, { status: PROCESSING })).resolves.toBe(true);
    await expect(monque.deleteJob(jobId, { status: PROCESSING })).resolves.toBe(false);
  });

  it.each([
    { expected: FAILED, status: CANCELLED },
    { expected: PENDING, status: PENDING },
  ])(
    "keeps a $status job when a retry expects the status $expected",
    async ({ expected, status }) => {
      const { monque, collection } = await suite.create();
      const job = JobFactory.build({ status });
      await collection.insertOne(job);

      await expect(
        monque.retryJob(job._id.toHexString(), { status: expected }),
      ).rejects.toMatchObject({ name: "JobStateError", currentStatus: status });
      await expect(collection.findOne()).resolves.toStrictEqual(job);
    },
  );

  it("retries a job that still has the expected status", async () => {
    const { monque, collection } = await suite.create();
    const job = JobFactory.build({ status: CANCELLED });
    await collection.insertOne(job);

    await expect(
      monque.retryJob(job._id.toHexString(), { status: CANCELLED }),
    ).resolves.toMatchObject({ status: PENDING });
  });

  it("announces each change once", async () => {
    const { monque } = await suite.create();
    const { _id } = await monque.enqueue("work", {});
    const id = _id.toHexString();
    const cancelled = vi.fn<(payload: MonqueEventMap["job:cancelled"]) => void>();
    const retried = vi.fn<(payload: MonqueEventMap["job:retried"]) => void>();
    const deleted = vi.fn<(payload: MonqueEventMap["job:deleted"]) => void>();
    monque.on("job:cancelled", cancelled);
    monque.on("job:retried", retried);
    monque.on("job:deleted", deleted);

    const cancelledJob = await monque.cancelJob(id);
    await expect(monque.cancelJob(id)).resolves.toStrictEqual(cancelledJob);
    const retriedJob = await monque.retryJob(id);
    await monque.deleteJob(id);
    await expect(monque.deleteJob(id)).resolves.toBe(false);

    expect(cancelled).toHaveBeenCalledExactlyOnceWith({ job: cancelledJob });
    expect(retried).toHaveBeenCalledExactlyOnceWith({ job: retriedJob, previousStatus: CANCELLED });
    expect(deleted).toHaveBeenCalledExactlyOnceWith({ jobId: id });
  });
});
