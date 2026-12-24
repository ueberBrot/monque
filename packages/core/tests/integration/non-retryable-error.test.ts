import { describe, expect, it } from "vite-plus/test";

import { JobStatus, NonRetryableError } from "@/index";
import type { Job } from "@/index";
import {
  uniqueCollectionName,
  waitFor,
  waitForStatus,
  useSchedulers,
} from "@test-utils/test-utils";

import { expireLease } from "./helpers";

describe("non-retryable handler errors", () => {
  const suite = useSchedulers("non-retryable-error");
  it("fails immediately, reports no automatic retry, and permits manual retry", async () => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("permanent"),
      maxAttempts: 10,
      baseRetryInterval: 10,
    });

    const error = new NonRetryableError("Account no longer exists");
    const failures: boolean[] = [];
    const errors: Error[] = [];
    monque.on("job:fail", (event) => {
      failures.push(event.willRetry);
      errors.push(event.error);
    });
    let repaired = false;
    monque.register("deliver", () => {
      if (!repaired) {
        throw error;
      }
    });
    const job = await monque.enqueue("deliver", {}, { uniqueKey: "account" });
    monque.start();
    await waitFor(() => failures.length > 0);
    expect({
      failures,
      errors,
    }).toStrictEqual({
      failures: [false],
      errors: [error],
    });
    const failed = await monque.getJob(job._id);
    expect(failed).toMatchObject({
      status: JobStatus.FAILED,
      failCount: 1,
      failReason: "Account no longer exists",
    });
    expect({
      failedClaimedBy: failed?.claimedBy,
      failedLockedAt: failed?.lockedAt,
    }).toStrictEqual({
      failedClaimedBy: undefined,
      failedLockedAt: undefined,
    });
    repaired = true;
    await monque.retryJob(job._id.toHexString());
    await waitForStatus(monque, job._id, JobStatus.COMPLETED);
    expect(failures).toStrictEqual([false]);
  });

  it("stops recurring jobs and releases their unique key", async () => {
    const { monque } = await suite.create({ collectionName: uniqueCollectionName("recurring") });
    monque.register("daily", () => {
      throw new NonRetryableError("Invalid subscription");
    });

    const job = await monque.schedule(
      "0 9 * * *",
      "daily",
      {},
      {
        timezone: "Europe/Berlin",
        uniqueKey: "subscription",
      },
    );

    await monque.rescheduleJob(job._id.toHexString(), new Date());
    monque.start();
    await waitForStatus(monque, job._id, JobStatus.FAILED);
    await monque.stop();
    await expect(monque.getJob(job._id)).resolves.toMatchObject({
      status: JobStatus.FAILED,
      failCount: 1,
      repeatInterval: "0 9 * * *",
      timezone: "Europe/Berlin",
    });

    const replacement = await monque.schedule(
      "0 9 * * *",
      "daily",
      {},
      {
        uniqueKey: "subscription",
        timezone: "Europe/Berlin",
      },
    );

    expect(replacement._id.equals(job._id)).toBe(false);

    const duplicate = await monque.schedule(
      "0 9 * * *",
      "daily",
      {},
      {
        uniqueKey: "subscription",
        timezone: "Europe/Berlin",
      },
    );

    expect(duplicate._id.equals(replacement._id)).toBe(true);
  });

  it("keeps retrying ordinary errors even when their name matches the special error", async () => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("transient"),
      maxAttempts: 3,
      baseRetryInterval: 10,
    });

    const failures: boolean[] = [];
    monque.on("job:fail", ({ willRetry }) => {
      failures.push(willRetry);
    });
    monque.register("transient", (job) => {
      if (job.failCount === 0) {
        const error = new Error("Temporary outage");
        error.name = "NonRetryableError";
        throw error;
      }
    });
    const job = await monque.enqueue("transient", {});
    monque.start();
    await waitForStatus(monque, job._id, JobStatus.COMPLETED);
    expect(failures).toStrictEqual([true]);
    await expect(monque.getJob(job._id)).resolves.toMatchObject({ failCount: 1 });
  });

  it("does not overwrite a recovered job when its former owner fails later", async () => {
    const collectionName = uniqueCollectionName("ownership");
    const { monque: first } = await suite.create({ collectionName, defaultWorkerConcurrency: 1 });
    const started: PromiseWithResolvers<void> = Promise.withResolvers();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    const failures: boolean[] = [];
    first.on("job:fail", ({ willRetry }) => {
      failures.push(willRetry);
    });
    first.register("owned", async () => {
      started.resolve();
      await release.promise;
      throw new NonRetryableError("Late failure");
    });
    const job = await first.enqueue("owned", {});
    first.start();

    try {
      await started.promise;
      await expireLease(suite.db.collection<Job>(collectionName), job._id);

      const { monque: second } = await suite.create({
        collectionName,
        defaultWorkerConcurrency: 1,
      });

      second.register("owned", () => {});
      second.start();
      await waitForStatus(second, job._id, JobStatus.COMPLETED);
    } finally {
      release.resolve();
      await first.stop();
    }

    await expect(first.getJob(job._id)).resolves.toMatchObject({
      status: JobStatus.COMPLETED,
      failCount: 0,
    });
    expect(failures).toStrictEqual([]);
  });
});
