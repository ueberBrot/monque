import { fromAny } from "@total-typescript/shoehorn";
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
  const { jobs } = await ownership.claim("work", [claimId]);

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

    const expire = async () => {
      await collection.updateOne({ _id: job._id }, { $set: { leaseExpiresAt: new Date(0) } });
    };

    return { collection, read, expire };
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
    time = 0;
    await ownership.renewClaims(["claim-1"]);
    const renewed = await read();
    expect({
      heartbeat: requireValue(renewed.lastHeartbeat).getTime() >= before,
      deadline: requireValue(renewed.leaseExpiresAt).getTime() >= deadline,
    }).toStrictEqual({ heartbeat: true, deadline: true });
  });

  it.each([null, ""])("completes a job with %j as its repeat interval", async (repeatInterval) => {
    const { collection, read } = await insertDueJob(fromAny({ repeatInterval }));
    const ownership = makeOwnership(collection, { now: () => 0 });
    await ownership.completeOwned(await claimJob(ownership, "claim-1"));
    await expect(read()).resolves.toMatchObject({ status: JobStatus.COMPLETED });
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
      await other.claim("work", ["other-1", "other-2"]);

      return await updateMany(...args);
    });
    const ownership = makeOwnership(collection, { now: () => 1 });
    const claimed = await ownership.claim("work", ["claim-1", "claim-2", "claim-3", "claim-4"]);
    expect(claimed).toMatchObject({
      jobs: [
        { priority: 3, claimId: "claim-3", claimedBy: "$clock-owner" },
        { priority: 2, claimId: "claim-4", claimedBy: "$clock-owner" },
      ],
      foundLast: false,
    });
    await ownership.releaseClaims(["claim-4"]);
    await expect(ownership.claim("work", ["claim-5", "claim-6", "claim-7"])).resolves.toMatchObject(
      {
        jobs: [{ priority: 2 }, { priority: 1 }],
        foundLast: true,
      },
    );
    await expect(ownership.findClaimed(["claim-3", "claim-4"])).resolves.toMatchObject([
      { priority: 3 },
    ]);
  });

  it("claims large jobs in parts, and ends no part after an error", async () => {
    const collection = db.collection(uniqueCollectionName("ownership"));

    const jobs = [5, 3, 1, 1].map((megabytes, index) =>
      JobFactoryHelpers.pending({
        name: "work",
        nextRunAt: new Date(index),
        data: "x".repeat(megabytes * 1024 * 1024),
      }),
    );

    await collection.insertMany(jobs);
    const ownership = makeOwnership(collection, { now: () => 10 });
    const updateMany = vi.spyOn(collection, "updateMany");
    updateMany.mockRejectedValueOnce(new Error("offline"));
    await expect(ownership.claim("work", ["1", "2", "3", "4", "5"])).rejects.toThrow("offline");
    expect(updateMany).toHaveBeenCalledTimes(3);
    await expect(collection.countDocuments({ status: JobStatus.PROCESSING })).resolves.toBe(3);
    await ownership.releaseClaims(["1", "2", "3", "4", "5"]);
    const claimed = await ownership.claim("work", ["1", "2", "3", "4", "5"]);
    expect({ ...claimed, jobs: claimed.jobs.map(({ _id }) => _id) }).toStrictEqual({
      jobs: jobs.map(({ _id }) => _id),
      foundLast: true,
    });
  });

  it("recovers an expired claim, and ignores what its holder still writes", async () => {
    const { collection, read, expire } = await insertDueJob();
    const ownership = makeOwnership(collection, { now: () => 0 });
    const claimed = await claimJob(ownership, "claim-1");
    await expire();
    await ownership.renewClaims(["claim-1"]);
    await expect(ownership.recoverStaleJobs([])).resolves.toBe(0);
    await expire();
    await expect(ownership.recoverStaleJobs([])).resolves.toBe(1);
    const recovered = await read();
    expect(recovered).toMatchObject({ status: JobStatus.PENDING });
    await ownership.renewClaims(["claim-1"]);
    await ownership.releaseClaims(["claim-1"]);

    const lateWrites = [
      await ownership.completeOwned(claimed),
      await ownership.failOwned(claimed, new Error("late"), RETRY),
    ];

    expect(lateWrites).toStrictEqual([null, null]);
    await expect(read()).resolves.toStrictEqual(recovered);
  });

  it("completes its own job after the lease, and leaves the claim of another holder alone", async () => {
    const { collection, read, expire } = await insertDueJob();
    const ownership = makeOwnership(collection, { now: () => 0 });
    await claimJob(ownership, "claim-1");
    await expire();
    await ownership.recoverStaleJobs([]);
    const replacement = await claimJob(ownership, "claim-2");
    await ownership.releaseClaims(["claim-1"]);
    await expect(read()).resolves.toMatchObject({
      claimId: "claim-2",
      status: JobStatus.PROCESSING,
    });
    await expire();
    await expect(ownership.completeOwned(replacement)).resolves.toMatchObject({
      status: JobStatus.COMPLETED,
    });
  });

  it("computes retries and recurring runs from the clock, the random setting and the timezone", async () => {
    const { collection } = await insertDueJob({
      priority: 7,
      repeatInterval: "0 9 * * *",
      timezone: "Europe/Berlin",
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
    await expect(ownership.claim("work", ["early"])).resolves.toStrictEqual({
      jobs: [],
      foundLast: true,
    });
    advance(2250);
    const nextClaim = await claimJob(ownership, "claim-2");
    const completed = await ownership.completeOwned(nextClaim);
    expect(completed).toMatchObject({
      status: JobStatus.PENDING,
      priority: 7,
      failCount: 0,
      nextRunAt: new Date("2026-01-01T08:00:00.000Z"),
      timezone: "Europe/Berlin",
      updatedAt: new Date(clock.now()),
    });
    expect(Object.keys(requireValue(completed))).not.toContain("failReason");
  });
});
