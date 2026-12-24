import { describe, expect, it, vi } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { Monque } from "@/scheduler";
import { NonRetryableError } from "@/shared";
import { uniqueCollectionName, useSchedulers, waitForStatus } from "@test-utils/test-utils.js";

describe("change streams", () => {
  const suite = useSchedulers("change-streams");

  it.each([false, true])(
    "refills capacity without streams or waiting for the fallback interval (failure: %s)",
    async (fail) => {
      const collectionName = uniqueCollectionName("jobs");
      const originalCollection = suite.db.collection.bind(suite.db);

      const collectionSpy = vi.spyOn(suite.db, "collection").mockImplementation((name, options) => {
        const collection = originalCollection(name, options);
        vi.spyOn(collection, "watch").mockImplementation(() => {
          throw new Error("Change streams unavailable");
        });

        return collection;
      });

      const monque = new Monque(suite.db, {
        collectionName,
        defaultWorkerConcurrency: 1,
        pollInterval: 60_000,
        safetyPollInterval: 60_000,
      });

      suite.track(monque);
      const started: PromiseWithResolvers<void> = Promise.withResolvers();
      const unavailable: PromiseWithResolvers<void> = Promise.withResolvers();
      const release: PromiseWithResolvers<void> = Promise.withResolvers();

      try {
        await monque.initialize();
        monque.once("changestream:fallback", () => {
          unavailable.resolve();
        });
        monque.register<{
          first: boolean;
        }>("work", async (job) => {
          if (job.data.first) {
            started.resolve();
            await release.promise;

            if (fail) {
              throw new NonRetryableError("Terminal failure");
            }
          }
        });
        await monque.enqueue("work", { first: true });
        const next = await monque.enqueue("work", { first: false });
        monque.start();
        await Promise.all([started.promise, unavailable.promise]);
        release.resolve();
        await waitForStatus(monque, next._id, JobStatus.COMPLETED, { timeout: 5000 });
        await expect(monque.getJob(next._id)).resolves.toMatchObject({ failCount: 0 });
      } finally {
        release.resolve();
        await monque.stop();
        collectionSpy.mockRestore();
      }
    },
  );
});
