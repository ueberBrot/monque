import { once } from "node:events";
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, inject, it, vi } from "vite-plus/test";
import { z } from "zod";

import type { MonqueEventMap } from "@/events";
import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import { Monque } from "@/scheduler";
import { SchedulerStateError } from "@/shared";
import {
  minutesFromNow,
  uniqueCollectionName,
  useSchedulers,
  waitFor,
  waitForStatus,
} from "@test-utils/test-utils";
import { JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { anyMatcher } from "@tests/setup/matchers.js";
import { requireValue } from "@tests/setup/require-value.js";

import { spyOnNextCollection } from "./helpers.js";

describe("leases", () => {
  const suite = useSchedulers("leases");
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    { options: {}, lease: 300_000, heartbeat: 30_000 },
    { options: { leaseDuration: 5005 }, lease: 5005, heartbeat: 500 },
    { options: { leaseDuration: 3_600_000 }, lease: 3_600_000, heartbeat: 30_000 },
  ])(
    "claims a job for $lease ms and promises a heartbeat every $heartbeat ms",
    async (expected) => {
      const { monque } = await suite.create(expected.options);
      const claimed: PromiseWithResolvers<Job> = Promise.withResolvers();
      monque.register("work", claimed.resolve);
      await monque.enqueue("work", {});
      monque.start();
      const { heartbeatInterval, lastHeartbeat, leaseExpiresAt } = await claimed.promise;

      expect({
        heartbeatInterval,
        lease: requireValue(leaseExpiresAt).getTime() - requireValue(lastHeartbeat).getTime(),
      }).toStrictEqual({ heartbeatInterval: expected.heartbeat, lease: expected.lease });
    },
  );

  it("recovers expired claims when it initializes, and leaves all other jobs alone", async () => {
    const collectionName = uniqueCollectionName("jobs");
    const collection = suite.db.collection<Job>(collectionName);
    const expired = { lockedAt: minutesFromNow(-6), leaseExpiresAt: minutesFromNow(-1) };

    const claims = [
      { name: "expired lease", ...expired },
      { name: "renewed lease", lockedAt: minutesFromNow(-120), leaseExpiresAt: minutesFromNow(4) },
      { name: "old claim without a lease", lockedAt: minutesFromNow(-31) },
      { name: "recent claim without a lease", lockedAt: minutesFromNow(-29) },
      { name: "completed", status: JobStatus.COMPLETED, ...expired },
    ];

    await collection.insertMany(
      claims.map((claim) => JobFactoryHelpers.processing({ ...claim, claimedBy: "other" })),
    );
    const monque = new Monque(suite.db, { collectionName });
    suite.track(monque);
    const recovered = vi.fn<(payload: MonqueEventMap["stale:recovered"]) => void>();
    monque.on("stale:recovered", recovered);
    await monque.initialize();

    expect(recovered).toHaveBeenCalledExactlyOnceWith({ count: 2 });
    const jobs = await collection.find().sort({ _id: 1 }).toArray();
    expect(jobs.map(({ name, status, claimedBy }) => ({ name, status, claimedBy }))).toStrictEqual([
      { name: "expired lease", status: JobStatus.PENDING, claimedBy: undefined },
      { name: "renewed lease", status: JobStatus.PROCESSING, claimedBy: "other" },
      { name: "old claim without a lease", status: JobStatus.PENDING, claimedBy: undefined },
      { name: "recent claim without a lease", status: JobStatus.PROCESSING, claimedBy: "other" },
      { name: "completed", status: JobStatus.COMPLETED, claimedBy: "other" },
    ]);
  });

  it("runs a job at the first heartbeat after the lease of its lost owner", async () => {
    const { clock, advance } = createManualClock(Date.now());
    const { monque, collection } = await suite.create({ clock, leaseDuration: 10_000 });
    monque.register("work", () => {});
    monque.start();

    const abandoned = JobFactoryHelpers.processing({
      name: "work",
      nextRunAt: new Date(clock.now()),
      claimedBy: "lost",
      claimId: "lost",
      leaseExpiresAt: minutesFromNow(-1),
    });

    await collection.insertOne(abandoned);
    advance(1000);
    await waitForStatus(monque, abandoned._id, JobStatus.COMPLETED);

    await expect(collection.findOne({ _id: abandoned._id })).resolves.not.toHaveProperty("claimId");
  });

  it.each([false, true])(
    "runs each job once if another process recovers one while a handler blocks the event loop (schema: %s)",
    async (hasSchema) => {
      const { monque, collection } = await suite.create({
        leaseDuration: 1000,
        defaultWorkerConcurrency: 20,
      });

      // The jobs run in the order of their payloads. After the first two, a claim takes many.
      const payloads = Array.from({ length: 20 }, (_, index) => index + 1);
      await monque.enqueueMany(payloads.map((data) => ({ data, name: "work", priority: -data })));
      const state = new Int32Array(new SharedArrayBuffer(4));
      const runs: number[] = [];
      monque.register<number>(
        "work",
        ({ data }) => {
          runs.push(data);

          if (Atomics.load(state, 0) === 0) {
            Atomics.store(state, 0, data);
            Atomics.wait(state, 0, data, 10_000);
          }
        },
        hasSchema ? { schema: z.number() } : {},
      );

      const thread = new Worker(new URL("../setup/recovery-thread.ts", import.meta.url), {
        workerData: {
          state,
          uri: inject("coreMongoUri"),
          db: collection.dbName,
          collection: collection.collectionName,
        },
      });

      await once(thread, "online");
      monque.start();
      await waitFor(
        async () =>
          (await collection.countDocuments({ status: JobStatus.COMPLETED })) === payloads.length,
        { timeout: 20_000 },
      );
      await thread.terminate();

      expect(Atomics.load(state, 0)).toBe(-1);
      expect(runs.toSorted((first, second) => first - second)).toStrictEqual(payloads);
    },
  );

  it.each([
    { renewal: 8999, started: true },
    { renewal: 9000, started: false },
  ])(
    "starts a job of a late claim only if heartbeats can arrive in time (renewal: $renewal ms, started: $started)",
    async ({ renewal, started }) => {
      const collectionName = uniqueCollectionName("slow");
      const collection = spyOnNextCollection(suite.db, collectionName);
      const { clock, advance } = createManualClock(Date.now());
      // Without polls and a change stream, the scheduler claims the job only once.
      vi.spyOn(collection, "watch").mockImplementation(() => {
        throw new Error("Change streams are not supported");
      });

      const { monque } = await suite.create({
        collectionName,
        clock,
        leaseDuration: 10_000,
        pollInterval: 600_000,
      });

      const claim = collection.findOneAndUpdate.bind(collection);
      const update = collection.updateMany.bind(collection);
      const updates = vi.spyOn(collection, "updateMany");
      vi.spyOn(collection, "findOneAndUpdate").mockImplementationOnce(async (...args) => {
        const job = await claim(...args);
        advance(1000);
        updates.mockImplementation(async (filter, change, options) => {
          const result = await update(filter, change, options);

          if (Array.isArray(change)) {
            updates.mockRestore();
            advance(renewal);
          }

          return result;
        });

        return job;
      });
      const handler = vi.fn<() => void>();
      const errors: Error[] = [];
      monque.register("work", handler);
      monque.on("scheduler:error", ({ error }) => {
        errors.push(error);
      });
      const { _id } = await monque.enqueue("work", {});
      monque.start();
      await waitFor(() => handler.mock.calls.length + errors.length > 0);
      await waitForStatus(monque, _id, started ? JobStatus.COMPLETED : JobStatus.PENDING);

      expect(handler).toHaveBeenCalledTimes(started ? 1 : 0);
      expect(errors.map(({ message }) => message.includes("too slowly"))).toStrictEqual(
        started ? [] : [true],
      );
    },
  );

  it.each([
    { label: "within two of its intervals", age: 45, claim: { heartbeatInterval: 30_000 } },
    { label: "too old", age: 75, claim: { heartbeatInterval: 30_000 }, free: true },
    { label: "too old for the own interval, without one", age: 45, claim: {}, free: true },
    {
      label: "recent, but its lease is over",
      age: 45,
      claim: { heartbeatInterval: 30_000, leaseExpiresAt: new Date(0) },
      free: true,
    },
  ])(
    "refuses an instance ID only while a job with it has a heartbeat ($label)",
    async ({ age, claim, free = false }) => {
      const collectionName = uniqueCollectionName("jobs");
      const lastHeartbeat = new Date(Date.now() - age * 1000);
      await suite.db.collection<Job>(collectionName).insertOne(
        JobFactoryHelpers.processing({
          lastHeartbeat,
          claimedBy: "shared",
          lockedAt: lastHeartbeat,
          leaseExpiresAt: minutesFromNow(5),
          ...claim,
        }),
      );

      const monque = new Monque(suite.db, {
        collectionName,
        schedulerInstanceId: "shared",
        leaseDuration: 5000,
      });

      suite.track(monque);
      const [result] = await Promise.allSettled([monque.initialize()]);

      expect(result).toStrictEqual(
        free
          ? { status: "fulfilled", value: undefined }
          : { status: "rejected", reason: anyMatcher(SchedulerStateError) },
      );
    },
  );
});
