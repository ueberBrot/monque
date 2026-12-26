import { fromAny } from "@total-typescript/shoehorn";
import { MongoNetworkError } from "mongodb";
import type { Collection, Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import type { MonqueClock } from "@/scheduler/types.js";
import { cleanupTestDb, getTestDb, uniqueCollectionName } from "@test-utils/test-utils";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { requireValue } from "@tests/setup/require-value.js";

const SIGNAL = new AbortController().signal;

const RETRY = { maxAttempts: 3, baseRetryInterval: 1000 };

const makeOwnership = (
  collection: Collection,
  clock: Pick<MonqueClock, "now">,
  schedulerInstanceId = "$clock-owner",
) => {
  const ctx = createMockContext();

  return new JobOwnership({
    ...ctx,
    collection,
    clock,
    random: () => 0.75,
    options: {
      ...ctx.options,
      schedulerInstanceId,
      leaseDuration: 30_000,
      heartbeatInterval: 3000,
    },
  });
};

const claimJob = async (ownership: JobOwnership, claimId: string) => {
  const { jobs } = await ownership.claim("work", [claimId], SIGNAL);

  return requireValue(jobs[0]);
};

describe(JobOwnership, () => {
  let db: Db;
  beforeAll(async () => {
    db = await getTestDb("ownership-clock");
  });

  afterAll(async () => {
    await cleanupTestDb(db);
  });

  const insertDueJob = async (overrides: Partial<PersistedJob> = {}) => {
    const collection = db.collection(uniqueCollectionName("ownership"));
    const job = JobFactoryHelpers.pending({ name: "work", nextRunAt: new Date(0), ...overrides });
    await collection.insertOne(job);

    const read = async () =>
      documentToPersistedJob(requireValue(await collection.findOne({ _id: job._id })));

    return { collection, read };
  };

  // The clock of MongoDB in a container can differ from the clock of the host.
  const readServerTime = async (): Promise<number> => {
    const { localTime } = z.object({ localTime: z.date() }).parse(await db.command({ hello: 1 }));

    return localTime.getTime();
  };

  it("takes the times of a claim from MongoDB, whatever the local clock says", async () => {
    const { collection, read } = await insertDueJob();
    let time = Date.UTC(2099, 0, 1);
    const ownership = makeOwnership(collection, { now: () => time });
    const before = await readServerTime();
    const claimed = await claimJob(ownership, "claim-1");
    const after = await readServerTime();
    const lockedAt = requireValue(claimed.lockedAt).getTime();
    const deadline = requireValue(claimed.leaseExpiresAt).getTime();
    expect(claimed).toMatchObject({ status: JobStatus.PROCESSING, claimedBy: "$clock-owner" });
    expect(lockedAt).toBeGreaterThanOrEqual(before);
    expect(lockedAt).toBeLessThanOrEqual(after);
    expect(deadline - lockedAt).toBe(30_000);
    const old = new Date(0);
    await collection.updateOne(
      {},
      { $set: { lastHeartbeat: old, updatedAt: old, leaseExpiresAt: old } },
    );
    time = 0;
    await ownership.renewClaims(["claim-1"]);
    const renewed = await read();
    expect({
      heartbeat: requireValue(renewed.lastHeartbeat).getTime() >= before,
      update: renewed.updatedAt.getTime() >= before,
      deadline: requireValue(renewed.leaseExpiresAt).getTime() >= deadline,
    }).toStrictEqual({ heartbeat: true, update: true, deadline: true });
  });

  it.each([null, ""])("completes a job with %j as its repeat interval", async (repeatInterval) => {
    const { collection, read } = await insertDueJob(fromAny({ repeatInterval }));
    const ownership = makeOwnership(collection, { now: () => 0 });
    await ownership.completeOwned(await claimJob(ownership, "claim-1"), new Date(0));
    await expect(read()).resolves.toMatchObject({ status: JobStatus.COMPLETED });
  });

  it.each(["completed", "failed"] as const)(
    "returns a %s job whose result is stored, also if the response got lost",
    async (status) => {
      const { collection, read } = await insertDueJob();
      const ownership = makeOwnership(collection, { now: () => 5000 });
      const job = await claimJob(ownership, "claim-1");
      const findOneAndUpdate = collection.findOneAndUpdate.bind(collection);
      vi.spyOn(collection, "findOneAndUpdate").mockImplementationOnce(async (...args) => {
        await findOneAndUpdate(...args);
        throw new MongoNetworkError("Connection lost");
      });

      const result = await (status === "completed"
        ? ownership.completeOwned(job, new Date(5000))
        : ownership.failOwned(job, new Error("broken"), { ...RETRY, maxAttempts: 1 }));

      expect(result).toMatchObject({ status, updatedAt: new Date(5000) });
      expect(result).toStrictEqual(await read());
    },
  );

  it("tells its own stored result from that of another scheduler", async () => {
    const { collection, read } = await insertDueJob();
    const ownership = makeOwnership(collection, { now: () => 5000 });
    const job = await claimJob(ownership, "claim-1");
    await ownership.completeOwned(job, new Date(5000));
    await expect(ownership.completeOwned(job, new Date(5000))).resolves.toBeNull();
    await expect(ownership.completeOwned(job, new Date(6000), true)).resolves.toBeNull();
    await expect(ownership.completeOwned(job, new Date(5000), true)).resolves.toStrictEqual(
      await read(),
    );
  });

  it("claims many jobs in their order, without those that another scheduler takes meanwhile", async () => {
    const collection = db.collection(uniqueCollectionName("ownership"));

    const jobs = [1, 5, 3, 4, 2].map((priority) =>
      JobFactoryHelpers.pending({ name: "work", nextRunAt: new Date(0), priority }),
    );

    await collection.insertMany(jobs);

    const other = makeOwnership(
      db.collection(collection.collectionName),
      { now: () => 1 },
      "other",
    );

    const updateMany = collection.updateMany.bind(collection);
    vi.spyOn(collection, "updateMany").mockImplementationOnce(async (...args) => {
      await other.claim("work", ["other-1", "other-2"], SIGNAL);

      return await updateMany(...args);
    });
    const ownership = makeOwnership(collection, { now: () => 1 });

    const claimed = await ownership.claim(
      "work",
      ["claim-1", "claim-2", "claim-3", "claim-4"],
      SIGNAL,
    );

    expect(claimed).toMatchObject({
      jobs: [
        { priority: 3, claimId: "claim-3", claimedBy: "$clock-owner" },
        { priority: 2, claimId: "claim-4", claimedBy: "$clock-owner" },
      ],
      foundLast: false,
    });
    await ownership.releaseClaims(["claim-4"]);
    await expect(
      ownership.claim("work", ["claim-5", "claim-6", "claim-7"], SIGNAL),
    ).resolves.toMatchObject({
      jobs: [{ priority: 2 }, { priority: 1 }],
      foundLast: true,
    });
    await expect(ownership.findOwned(["claim-3", "claim-4"])).resolves.toStrictEqual(["claim-3"]);
  });

  it("claims large jobs in at most five parts at once, and ends no part after an error", async () => {
    const collection = db.collection(uniqueCollectionName("ownership"));

    const jobs = [5, 3, 1, 1, 5, 5, 5].map((megabytes, index) =>
      JobFactoryHelpers.pending({
        name: "work",
        nextRunAt: new Date(index),
        data: "x".repeat(megabytes * 1024 * 1024),
      }),
    );

    await collection.insertMany(jobs);
    const claimIds = ["1", "2", "3", "4", "5", "6", "7", "8"];
    const ownership = makeOwnership(collection, { now: () => 10 });
    const updateMany = vi.spyOn(collection, "updateMany");
    updateMany.mockRejectedValueOnce(new Error("offline"));
    await expect(ownership.claim("work", claimIds, SIGNAL)).rejects.toThrow("offline");
    expect(updateMany).toHaveBeenCalledTimes(5);
    await expect(collection.countDocuments({ status: JobStatus.PROCESSING })).resolves.toBe(5);
    await ownership.releaseClaims(claimIds);
    const claimed = await ownership.claim("work", claimIds, SIGNAL);
    expect({ ...claimed, jobs: claimed.jobs.map(({ _id }) => _id) }).toStrictEqual({
      jobs: jobs.map(({ _id }) => _id),
      foundLast: true,
    });
  });

  it("claims no further parts of many jobs after an abort", async () => {
    const collection = db.collection(uniqueCollectionName("ownership"));
    const claimIds = ["1", "2", "3", "4", "5", "6"];
    const data = "x".repeat(5 * 1024 * 1024);

    await collection.insertMany(
      claimIds.map(() => JobFactoryHelpers.pending({ name: "work", nextRunAt: new Date(0), data })),
    );

    const controller = new AbortController();
    const updateMany = collection.updateMany.bind(collection);
    vi.spyOn(collection, "updateMany").mockImplementationOnce(async (...args) => {
      controller.abort();

      return await updateMany(...args);
    });
    const ownership = makeOwnership(collection, { now: () => 1 });
    const { jobs } = await ownership.claim("work", claimIds, controller.signal);

    expect(jobs).toHaveLength(5);
    await expect(collection.countDocuments({ status: JobStatus.PENDING })).resolves.toBe(1);
  });

  it("does not shorten a lease when an earlier renewal finishes last", async () => {
    const { collection, read } = await insertDueJob();
    const ownership = makeOwnership(collection, { now: () => 0 });
    const { _id } = await claimJob(ownership, "claim-1");
    const later = new Date(Date.UTC(2099, 0, 1));
    const renewed = { leaseExpiresAt: later, lastHeartbeat: later, updatedAt: later };
    await collection.updateOne({ _id }, { $set: renewed });

    await expect(ownership.renewClaims(["claim-1"])).resolves.toBe(1);
    await expect(read()).resolves.toMatchObject(renewed);
  });

  it.each([
    { lease: "without a lease", heartbeat: "application", active: true },
    { lease: "without a lease", heartbeat: "server", active: false },
    { lease: "with a lease", heartbeat: "application", active: true },
    { lease: "with a lease", heartbeat: "server", active: true },
  ])(
    "compares the heartbeat of a claim $lease with the right clock ($heartbeat)",
    async ({ lease, heartbeat, active }) => {
      const applicationTime = Date.UTC(2099, 0, 1);

      const lastHeartbeat = new Date(
        heartbeat === "server" ? await readServerTime() : applicationTime,
      );

      const { collection } = await insertDueJob({
        lastHeartbeat,
        status: JobStatus.PROCESSING,
        claimedBy: "$clock-owner",
        heartbeatInterval: 30_000,
        ...(lease === "with a lease" && { leaseExpiresAt: lastHeartbeat }),
      });

      const ownership = makeOwnership(collection, { now: () => applicationTime });

      await expect(ownership.findActiveInstanceJob()).resolves.toBe(active ? "work" : null);
    },
  );

  it("computes retries and recurring runs from the clock, the random setting and the timezone", async () => {
    const { collection } = await insertDueJob({
      priority: 7,
      repeatInterval: "0 9 * * *",
      timezone: "Asia/Tokyo",
    });

    const { clock, advance } = createManualClock(Date.UTC(2026, 0, 1, 7));
    const ownership = makeOwnership(collection, clock);
    const claimed = await claimJob(ownership, "claim-1");
    const retried = await ownership.failOwned(claimed, new Error("retry me"), RETRY);
    expect(retried).toMatchObject({
      status: JobStatus.PENDING,
      priority: 7,
      failCount: 1,
      failReason: "retry me",
      nextRunAt: new Date("2026-01-01T07:00:02.250Z"),
    });
    expect(retried).not.toHaveProperty("claimId");
    await expect(ownership.claim("work", ["early"], SIGNAL)).resolves.toStrictEqual({
      jobs: [],
      foundLast: true,
    });
    advance(2250);
    const nextClaim = await claimJob(ownership, "claim-2");
    const completed = await ownership.completeOwned(nextClaim, new Date(clock.now()));
    expect(completed).toMatchObject({
      status: JobStatus.PENDING,
      priority: 7,
      failCount: 0,
      nextRunAt: new Date("2026-01-02T00:00:00.000Z"),
      timezone: "Asia/Tokyo",
      updatedAt: new Date(clock.now()),
    });
    expect(Object.keys(requireValue(completed))).not.toContain("failReason");
  });
});
