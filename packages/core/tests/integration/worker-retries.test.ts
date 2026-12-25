import { describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/index";
import {
  uniqueCollectionName,
  waitFor,
  waitForStatus,
  useSchedulers,
} from "@test-utils/test-utils";

describe("worker retry options", () => {
  const suite = useSchedulers("worker-retries");
  it("applies independent failure limits while other workers inherit defaults", async () => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("retry-options"),
      maxAttempts: 1,
      baseRetryInterval: 0,
      pollInterval: 20,
      safetyPollInterval: 20,
    });

    const fail = vi.fn<() => Promise<void>>().mockRejectedValue(new Error("Unavailable"));
    const customOptions = { maxAttempts: 2, concurrency: 1 };
    monque.register("custom", fail, customOptions);
    monque.register("default", fail);
    const custom = await monque.enqueue("custom", {});
    const inherited = await monque.enqueue("default", {});
    monque.start();
    await waitFor(async () => {
      const [customJob, inheritedJob] = await Promise.all([
        monque.getJob(custom._id),
        monque.getJob(inherited._id),
      ]);

      return customJob?.status === JobStatus.FAILED && inheritedJob?.status === JobStatus.FAILED;
    });
    await expect(monque.getJob(custom._id)).resolves.toMatchObject({ failCount: 2 });
    await expect(monque.getJob(inherited._id)).resolves.toMatchObject({ failCount: 1 });
  });

  it.each([
    { options: { baseRetryInterval: 1000 }, min: 1500, max: 2500 },
    { options: { maxBackoffDelay: 1000 }, min: 750, max: 1000 },
  ])("uses worker backoff settings $options", async ({ options, min, max }) => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("backoff-options"),
      baseRetryInterval: 20_000,
    });

    monque.register(
      "work",
      () => {
        throw new Error("Unavailable");
      },
      options,
    );

    const failure = Promise.withResolvers<{
      nextRunAt: Date;
      updatedAt: Date;
    }>();

    monque.once("job:fail", ({ job }) => {
      failure.resolve(job);
    });
    await monque.enqueue("work", {});
    monque.start();
    const job = await failure.promise;
    await monque.stop();
    const delay = job.nextRunAt.getTime() - job.updatedAt.getTime();
    expect(delay).toBeGreaterThanOrEqual(min);
    expect(delay).toBeLessThanOrEqual(max + 50);
  });

  it("keeps the retry policy of an execution when its worker is replaced", async () => {
    const { monque } = await suite.create({
      collectionName: uniqueCollectionName("retry-replacement"),
      baseRetryInterval: 0,
      pollInterval: 20,
      safetyPollInterval: 20,
    });

    const started: PromiseWithResolvers<void> = Promise.withResolvers();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    monque.register(
      "work",
      async () => {
        started.resolve();
        await release.promise;
        throw new Error("Original failure");
      },
      { maxAttempts: 1 },
    );
    const job = await monque.enqueue("work", {});
    monque.start();

    try {
      await started.promise;
      monque.register(
        "work",
        () => {
          throw new Error("Replacement failure");
        },
        {
          replace: true,
          maxAttempts: 5,
        },
      );
      release.resolve();
      await waitForStatus(monque, job._id, JobStatus.FAILED);
      await expect(monque.getJob(job._id)).resolves.toMatchObject({
        failCount: 1,
        failReason: "Original failure",
      });
    } finally {
      release.resolve();
    }
  });
});
