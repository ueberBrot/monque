import { it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { TestClock } from "effect/testing";
import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import type { Job } from "@/jobs";
import { Monque } from "@/scheduler";
import { JobOwnership, makeNativeJobOwnershipLayer } from "@/scheduler/services/job-ownership.js";
import { ConnectionError } from "@/shared";
import { TEST_CONSTANTS } from "@test-utils/constants.js";
import {
  cleanupTestDb,
  clearCollection,
  getTestDb,
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
} from "@test-utils/test-utils.js";
import { JobFactoryHelpers } from "@tests/factories/job.factory.js";

describe("Instance Collision Detection", () => {
  let db: Db;
  let collectionName: string;
  const monqueInstances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("instance-collision");
  });

  afterEach(async () => {
    await stopMonqueInstances(monqueInstances);

    if (collectionName) {
      await clearCollection(db, collectionName);
    }
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it("throws when second instance initializes with same schedulerInstanceId while first is active", async () => {
    const release: PromiseWithResolvers<void> = Promise.withResolvers();

    try {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      const sharedId = "shared-collision-id";

      const monque1 = new Monque(db, {
        collectionName,
        schedulerInstanceId: sharedId,
        pollInterval: 100,
      });

      monqueInstances.push(monque1);
      await monque1.initialize();
      // Register a long-running worker and start processing
      let jobStarted = false;
      monque1.register(TEST_CONSTANTS.JOB_NAME, async () => {
        jobStarted = true;
        // Hold the job long enough for the test
        await release.promise;
      });
      await monque1.enqueue(TEST_CONSTANTS.JOB_NAME, { value: "collision-test" });
      monque1.start();
      // Wait for the job to start processing and heartbeat to be written
      await waitFor(() => jobStarted, { timeout: 5000 });

      // Create second instance with same ID — should fail
      const monque2 = new Monque(db, {
        collectionName,
        schedulerInstanceId: sharedId,
        pollInterval: 100,
      });

      monqueInstances.push(monque2);
      await expect(monque2.initialize()).rejects.toThrow(ConnectionError);
      await expect(
        // Need fresh instance since initialize() may have partially set state
        new Monque(db, {
          collectionName,
          schedulerInstanceId: sharedId,
          pollInterval: 100,
        }).initialize(),
      ).rejects.toThrow(/schedulerInstanceId/u);
    } finally {
      release.resolve();
    }
  });

  it("allows second instance after first stops (no false positive)", async () => {
    collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
    const sharedId = "stop-then-start-id";

    const monque1 = new Monque(db, {
      collectionName,
      schedulerInstanceId: sharedId,
      pollInterval: 100,
    });

    monqueInstances.push(monque1);
    await monque1.initialize();
    // Register worker, process a job, then stop
    let completed = false;
    monque1.on("job:complete", () => {
      completed = true;
    });
    monque1.register(TEST_CONSTANTS.JOB_NAME, () => {});
    await monque1.enqueue(TEST_CONSTANTS.JOB_NAME, { value: "will-complete" });
    monque1.start();
    await waitFor(() => completed, { timeout: 5000 });
    await monque1.stop();

    // Second instance with same ID should succeed (job is completed, not processing)
    const monque2 = new Monque(db, {
      collectionName,
      schedulerInstanceId: sharedId,
      pollInterval: 100,
    });

    monqueInstances.push(monque2);
    await expect(monque2.initialize()).resolves.toBeUndefined();
  });

  it("allows second instance after crash recovery (stale heartbeat)", async () => {
    collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
    const sharedId = "crashed-instance-id";
    // Insert a fake processing document with an old heartbeat directly into the collection
    // This simulates a crashed instance that left a processing job behind
    const collection = db.collection<Job>(collectionName);
    const staleTime = new Date(Date.now() - 31 * 60_000);

    const staleJob = JobFactoryHelpers.processing({
      name: "stale-crash-job",
      data: { value: "from-crashed-instance" },
      nextRunAt: new Date(Date.now() - 10_000),
      claimedBy: sharedId,
      lockedAt: staleTime,
      lastHeartbeat: staleTime,
      heartbeatInterval: 200,
      createdAt: staleTime,
      updatedAt: staleTime,
    });

    await collection.insertOne(staleJob);

    // Stale recovery runs first (resets the old doc to pending),
    // then collision check finds no active processing jobs → success
    const monque2 = new Monque(db, {
      collectionName,
      schedulerInstanceId: sharedId,
      pollInterval: 100,
    });

    monqueInstances.push(monque2);
    await expect(monque2.initialize()).resolves.toBeUndefined();
    // Verify the stale job was recovered to pending
    const doc = await collection.findOne({ name: "stale-crash-job" });
    expect({
      docStatus: doc?.status,
      docClaimedBy: doc?.claimedBy,
    }).toStrictEqual({
      docStatus: "pending",
      docClaimedBy: undefined,
    });
  });

  it.each([
    { age: 45, claim: { heartbeatInterval: 30_000 }, active: true },
    { age: 75, claim: { heartbeatInterval: 30_000 }, active: false },
    { age: 75, claim: {}, active: false },
  ])(
    "uses the heartbeat interval of the claim (heartbeat $age s old, $claim)",
    async ({ age, claim, active }) => {
      collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
      const heartbeat = new Date(Date.now() - age * 1000);

      await db.collection<Job>(collectionName).insertOne(
        JobFactoryHelpers.processing({
          claimedBy: "long-lease-id",
          lockedAt: heartbeat,
          lastHeartbeat: heartbeat,
          ...claim,
          leaseExpiresAt: new Date(heartbeat.getTime() + 300_000),
        }),
      );

      const monque = new Monque(db, {
        collectionName,
        schedulerInstanceId: "long-lease-id",
        leaseDuration: 5000,
      });

      monqueInstances.push(monque);
      const [result] = await Promise.allSettled([monque.initialize()]);
      expect(result.status).toBe(active ? "rejected" : "fulfilled");
    },
  );

  effectIt.effect.each([
    { lease: "unleased", heartbeat: "application", active: true },
    { lease: "unleased", heartbeat: "server", active: false },
    { lease: "leased", heartbeat: "application", active: true },
    { lease: "leased", heartbeat: "server", active: true },
  ])(
    "compares an $lease heartbeat of the $heartbeat clock when the clocks differ",
    ({ lease, heartbeat, active }) =>
      Effect.gen(function* skewedClocks() {
        collectionName = uniqueCollectionName(TEST_CONSTANTS.COLLECTION_NAME);
        const applicationTime = new Date(Date.UTC(2099, 0, 1));
        const lastHeartbeat = heartbeat === "server" ? new Date() : applicationTime;
        yield* TestClock.setTime(applicationTime.getTime());
        yield* Effect.promise(
          async () =>
            await db.collection<Job>(collectionName).insertOne(
              JobFactoryHelpers.processing({
                name: "claimed",
                claimedBy: "skewed-id",
                heartbeatInterval: 30_000,
                lastHeartbeat,
                ...(lease === "leased" && { leaseExpiresAt: lastHeartbeat }),
              }),
            ),
        );

        const found = yield* JobOwnership.use((ownership) => ownership.findActiveInstanceJob).pipe(
          Effect.provide(
            makeNativeJobOwnershipLayer(db.collection(collectionName), "skewed-id", {
              leaseDuration: 300_000,
              heartbeatInterval: 30_000,
              maxRetries: 10,
              baseRetryInterval: 1000,
            }),
          ),
        );

        expect(found).toBe(active ? "claimed" : null);
      }),
  );
});
