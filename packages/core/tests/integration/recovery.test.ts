import { describe, expect, it, vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import type { Job } from "@/jobs";
import { JobStatus } from "@/jobs";
import { Monque } from "@/scheduler";
import { minutesFromNow, uniqueCollectionName, useSchedulers } from "@test-utils/test-utils.js";
import { JobFactoryHelpers } from "@tests/factories/job.factory.js";

describe("recovery", () => {
  const suite = useSchedulers("recovery");

  it("returns expired claims to pending on startup, and leaves all other jobs alone", async () => {
    const collectionName = uniqueCollectionName("jobs");
    const collection = suite.db.collection<Job>(collectionName);

    const claims = [
      { name: "expired lease", lockedAt: minutesFromNow(-6), leaseExpiresAt: minutesFromNow(-1) },
      { name: "renewed lease", lockedAt: minutesFromNow(-120), leaseExpiresAt: minutesFromNow(4) },
      { name: "old claim without a lease", lockedAt: minutesFromNow(-31) },
      { name: "recent claim without a lease", lockedAt: minutesFromNow(-29) },
      {
        name: "completed",
        status: JobStatus.COMPLETED,
        lockedAt: minutesFromNow(-6),
        leaseExpiresAt: minutesFromNow(-1),
      },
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
});
