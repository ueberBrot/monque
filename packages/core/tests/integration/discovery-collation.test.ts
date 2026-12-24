import { describe, expect, it } from "vite-plus/test";

import { uniqueCollectionName, waitFor, useSchedulers } from "@test-utils/test-utils.js";

describe("discovery with collection collation", () => {
  const suite = useSchedulers("discovery-collation");
  it.each([false, true])("discovers a persisted case-variant job, future: %s", async (future) => {
    const collectionName = uniqueCollectionName("case-variant");
    await suite.db.createCollection(collectionName, { collation: { locale: "en", strength: 2 } });

    const { monque } = await suite.create({
      collectionName,
      pollInterval: 60_000,
      safetyPollInterval: 60_000,
    });

    const handled: string[] = [];
    monque.register("email", (job) => {
      handled.push(job.name);
    });
    await monque.enqueue("EMAIL", {}, { runAt: new Date(Date.now() + (future ? 700 : 0)) });
    monque.start();
    await waitFor(() => handled.length === 1, { timeout: 3000, interval: 10 });
    expect(handled).toStrictEqual(["EMAIL"]);
  });

  it("preserves shared-slot fairness for collation-equivalent registered names", async () => {
    const collectionName = uniqueCollectionName("equivalent-workers");
    await suite.db.createCollection(collectionName, { collation: { locale: "en", strength: 2 } });

    const { monque } = await suite.create({
      collectionName,
      instanceConcurrency: 1,
      pollInterval: 60_000,
      safetyPollInterval: 60_000,
    });

    const handledBy: string[] = [];

    for (const name of ["email", "EMAIL"]) {
      monque.register(name, () => {
        handledBy.push(name);
      });
    }

    await monque.enqueueMany(Array.from({ length: 4 }, () => ({ name: "EMAIL", data: {} })));
    monque.start();
    await waitFor(() => handledBy.length === 4, { timeout: 3000, interval: 10 });
    expect(handledBy).toStrictEqual(["email", "EMAIL", "email", "EMAIL"]);
  });
});
