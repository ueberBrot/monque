import { setTimeout as pauseFor } from "node:timers/promises";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/index";
import { uniqueCollectionName, waitForStatus, useSchedulers } from "@test-utils/test-utils";

describe("replacing a running worker", () => {
  const suite = useSchedulers("worker-replacement");
  it.each([false, true])(
    "keeps active jobs visible until they finish (failure: %s)",
    async (fail) => {
      const { monque } = await suite.create({
        collectionName: uniqueCollectionName("replacement"),
        defaultWorkerConcurrency: 1,
        maxAttempts: 1,
        pollInterval: 20,
        safetyPollInterval: 20,
      });

      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const release: PromiseWithResolvers<void> = Promise.withResolvers();
      const order: string[] = [];
      monque.register("work", async () => {
        started.resolve();
        await release.promise;
        order.push("original");

        if (fail) {
          throw new Error("Original handler failed");
        }
      });
      const original = await monque.enqueue("work", {});
      monque.start();

      try {
        await started.promise;
        monque.register(
          "work",
          () => {
            order.push("replacement");
          },
          { replace: true },
        );
        monque.register(
          "work",
          () => {
            order.push("latest");
          },
          { replace: true },
        );
        await expect(monque.getQueueViewSummaries()).resolves.toMatchObject([
          { worker: { activeCount: 1, concurrency: 1 } },
        ]);
        const next = await monque.enqueue("work", {});
        await pauseFor(100);
        await expect(monque.getJob(next._id)).resolves.toMatchObject({ status: JobStatus.PENDING });
        release.resolve();
        await waitForStatus(monque, next._id, JobStatus.COMPLETED);
        await monque.stop();
        expect(order).toStrictEqual(["original", "latest"]);
        await expect(monque.getJob(original._id)).resolves.toMatchObject({
          status: fail ? JobStatus.FAILED : JobStatus.COMPLETED,
        });
        await expect(monque.getQueueViewSummaries()).resolves.toMatchObject([
          { worker: { activeCount: 0 } },
        ]);
      } finally {
        release.resolve();
        await monque.stop();
      }
    },
  );

  it("drains the original handler during shutdown after replacement", async () => {
    const { monque } = await suite.create({ collectionName: uniqueCollectionName("drain") });
    const started: PromiseWithResolvers<void> = Promise.withResolvers();
    const release: PromiseWithResolvers<void> = Promise.withResolvers();
    monque.register("work", async () => {
      started.resolve();
      await release.promise;
    });
    const job = await monque.enqueue("work", {});
    monque.start();
    let stopped = false;

    try {
      await started.promise;
      monque.register("work", () => {}, { replace: true });

      // oxlint-disable-next-line promise/always-return -- Observe Promise<void> completion in this reaction; the chain is awaited below.
      const stopping = monque.stop().then(() => {
        stopped = true;
      });

      await pauseFor(100);
      expect(stopped).toBe(false);
      release.resolve();
      await stopping;
      await expect(monque.getJob(job._id)).resolves.toMatchObject({ status: JobStatus.COMPLETED });
    } finally {
      release.resolve();
      await waitForStatus(monque, job._id, JobStatus.COMPLETED);
      await monque.stop();
    }
  });
});
