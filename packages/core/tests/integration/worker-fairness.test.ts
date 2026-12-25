import type { Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { Monque } from "@/index";
import { cleanupTestDb, getTestDb, uniqueCollectionName, waitFor } from "@test-utils/test-utils";

describe("worker fairness", () => {
  let db: Db;
  beforeAll(async () => {
    db = await getTestDb("worker-fairness");
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it.each([false, true])(
    "serves a waiting worker before refilling a busy worker (new job for the busy one: %s)",
    async (hasNewJob) => {
      const monque = new Monque(db, {
        collectionName: uniqueCollectionName("fairness"),
        instanceConcurrency: 1,
        pollInterval: hasNewJob ? 60_000 : 20,
        safetyPollInterval: hasNewJob ? 60_000 : 20,
      });

      await monque.initialize();
      const started: string[] = [];
      const releases: (() => void)[] = [];
      monque.register("empty", () => {});
      monque.register("busy", async () => {
        started.push("busy");
        const release: PromiseWithResolvers<void> = Promise.withResolvers();
        releases.push(release.resolve);
        await release.promise;
      });
      monque.register("waiting", () => {
        started.push("waiting");
      });
      await monque.enqueue("busy", {});
      await monque.enqueue("busy", {});
      await monque.enqueue("waiting", {});
      monque.start();

      try {
        await waitFor(() => started.length === 1);

        if (hasNewJob) {
          await monque.enqueue("busy", {});
        }

        releases[0]?.();
        await waitFor(() => started.length >= 2);
        expect(started.slice(0, 2)).toStrictEqual(["busy", "waiting"]);
      } finally {
        const stopping = monque.stop();

        for (const release of releases) {
          release();
        }

        await stopping;
      }
    },
  );
});
