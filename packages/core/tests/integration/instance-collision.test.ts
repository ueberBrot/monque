import { describe, expect, it } from "vite-plus/test";

import type { Job } from "@/jobs";
import { Monque } from "@/scheduler";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { SchedulerStateError } from "@/shared";
import { uniqueCollectionName, waitFor, useSchedulers } from "@test-utils/test-utils.js";
import { createMockContext } from "@tests/factories";
import { JobFactoryHelpers } from "@tests/factories/job.factory.js";

describe("Instance Collision Detection", () => {
  const suite = useSchedulers("instance-collision");
  let collectionName: string;

  it("throws when second instance initializes with same schedulerInstanceId while first is active", async () => {
    const release: PromiseWithResolvers<void> = Promise.withResolvers();

    try {
      collectionName = uniqueCollectionName("monque_jobs");
      const sharedId = "shared-collision-id";

      const { monque: monque1 } = await suite.create({
        collectionName,
        schedulerInstanceId: sharedId,
        pollInterval: 100,
      });

      // Register a long-running worker and start processing
      let jobStarted = false;
      monque1.register("test-job", async () => {
        jobStarted = true;
        // Hold the job long enough for the test
        await release.promise;
      });
      await monque1.enqueue("test-job", { value: "collision-test" });
      monque1.start();
      // Wait for the job to start processing and heartbeat to be written
      await waitFor(() => jobStarted, { timeout: 5000 });

      // Create second instance with same ID — should fail
      const monque2 = new Monque(suite.db, {
        collectionName,
        schedulerInstanceId: sharedId,
        pollInterval: 100,
      });

      suite.track(monque2);
      await expect(monque2.initialize()).rejects.toThrow(SchedulerStateError);
      await expect(
        // Need fresh instance since initialize() may have partially set state
        new Monque(suite.db, {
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
    collectionName = uniqueCollectionName("monque_jobs");
    const sharedId = "stop-then-start-id";

    const { monque: monque1 } = await suite.create({
      collectionName,
      schedulerInstanceId: sharedId,
      pollInterval: 100,
    });

    // Register worker, process a job, then stop
    let completed = false;
    monque1.on("job:complete", () => {
      completed = true;
    });
    monque1.register("test-job", () => {});
    await monque1.enqueue("test-job", { value: "will-complete" });
    monque1.start();
    await waitFor(() => completed, { timeout: 5000 });
    await monque1.stop();

    // Second instance with same ID should succeed (job is completed, not processing)
    const monque2 = new Monque(suite.db, {
      collectionName,
      schedulerInstanceId: sharedId,
      pollInterval: 100,
    });

    suite.track(monque2);
    await expect(monque2.initialize()).resolves.toBeUndefined();
  });

  it("allows second instance after crash recovery (stale heartbeat)", async () => {
    collectionName = uniqueCollectionName("monque_jobs");
    const sharedId = "crashed-instance-id";
    // Insert a fake processing document with an old heartbeat directly into the collection
    // This simulates a crashed instance that left a processing job behind
    const collection = suite.db.collection<Job>(collectionName);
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
    const monque2 = new Monque(suite.db, {
      collectionName,
      schedulerInstanceId: sharedId,
      pollInterval: 100,
    });

    suite.track(monque2);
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
      collectionName = uniqueCollectionName("monque_jobs");
      const heartbeat = new Date(Date.now() - age * 1000);

      await suite.db.collection<Job>(collectionName).insertOne(
        JobFactoryHelpers.processing({
          claimedBy: "long-lease-id",
          lockedAt: heartbeat,
          lastHeartbeat: heartbeat,
          ...claim,
          leaseExpiresAt: new Date(heartbeat.getTime() + 300_000),
        }),
      );

      const monque = new Monque(suite.db, {
        collectionName,
        schedulerInstanceId: "long-lease-id",
        leaseDuration: 5000,
      });

      suite.track(monque);
      const [result] = await Promise.allSettled([monque.initialize()]);
      expect(result.status).toBe(active ? "rejected" : "fulfilled");
    },
  );

  it.each([
    { lease: "unleased", heartbeat: "application", active: true },
    { lease: "unleased", heartbeat: "server", active: false },
    { lease: "leased", heartbeat: "application", active: true },
    { lease: "leased", heartbeat: "server", active: true },
  ])(
    "compares an $lease heartbeat of the $heartbeat clock when the clocks differ",
    async ({ lease, heartbeat, active }) => {
      collectionName = uniqueCollectionName("monque_jobs");
      const applicationTime = Date.UTC(2099, 0, 1);
      const lastHeartbeat = heartbeat === "server" ? new Date() : new Date(applicationTime);
      await suite.db.collection<Job>(collectionName).insertOne(
        JobFactoryHelpers.processing({
          name: "claimed",
          claimedBy: "skewed-id",
          heartbeatInterval: 30_000,
          lastHeartbeat,
          ...(lease === "leased" && { leaseExpiresAt: lastHeartbeat }),
        }),
      );
      const ctx = createMockContext();

      const ownership = new JobOwnership({
        ...ctx,
        collection: suite.db.collection(collectionName),
        clock: { now: () => applicationTime },
        options: { ...ctx.options, schedulerInstanceId: "skewed-id" },
      });

      await expect(ownership.findActiveInstanceJob()).resolves.toBe(active ? "claimed" : null);
    },
  );
});
