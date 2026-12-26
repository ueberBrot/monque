import { fromPartial } from "@total-typescript/shoehorn";
import { MongoServerSelectionError } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { fromOtherDriver } from "@tests/setup/foreign-driver.js";

const RETRY = { maxAttempts: 3, baseRetryInterval: 1000 };

// The integration tests check claims and results against MongoDB.
describe(JobOwnership, () => {
  it("repeats a failed release, unless the driver found no server", async () => {
    const ctx = createMockContext();
    const ownership = new JobOwnership(ctx);
    ctx.mockCollection.updateMany.mockRejectedValueOnce(new Error("Failover"));
    await ownership.releaseClaims(["claim-1"]);
    expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(2);
    const failure = fromOtherDriver(new MongoServerSelectionError("No server", fromPartial({})));
    ctx.mockCollection.updateMany.mockRejectedValueOnce(failure);
    await expect(ownership.releaseClaims(["claim-1"])).rejects.toBe(failure);
    expect(ctx.mockCollection.updateMany).toHaveBeenCalledTimes(3);
  });

  it("repeats the write of a result once", async () => {
    const ctx = createMockContext();
    const ownership = new JobOwnership(ctx);
    const job = JobFactoryHelpers.processing();
    const { findOneAndUpdate } = ctx.mockCollection;
    findOneAndUpdate.mockRejectedValueOnce(new Error("No connection")).mockResolvedValueOnce(job);
    await expect(ownership.completeOwned(job, new Date(0))).resolves.toStrictEqual(job);
    expect(findOneAndUpdate.mock.calls[1]).toStrictEqual(findOneAndUpdate.mock.calls[0]);
    const failure = new Error("Still no connection");
    findOneAndUpdate.mockRejectedValue(failure);
    await expect(ownership.failOwned(job, new Error("Failed"), RETRY)).rejects.toBe(failure);
    expect(findOneAndUpdate).toHaveBeenCalledTimes(4);
  });

  it("stores a failure whose message is not a string", async () => {
    const ctx = createMockContext();
    const ownership = new JobOwnership(ctx);
    const { findOneAndUpdate } = ctx.mockCollection;
    findOneAndUpdate.mockResolvedValue(null);
    const error = Object.assign(new Error("Failed"), { message: 404 });
    await ownership.failOwned(JobFactoryHelpers.processing(), error, RETRY);
    expect(findOneAndUpdate.mock.calls[0]?.[1]).toMatchObject({ $set: { failReason: "404" } });
  });

  it("schedules the next run in the timezone of the job", async () => {
    const ctx = createMockContext();
    const ownership = new JobOwnership(ctx);
    ctx.mockCollection.findOneAndUpdate.mockResolvedValueOnce(null);
    await ownership.completeOwned(
      JobFactoryHelpers.processing({
        repeatInterval: "0 9 * * *",
        timezone: "America/New_York",
      }),
      new Date("2026-01-15T12:00:00.000Z"),
    );
    expect(ctx.mockCollection.findOneAndUpdate.mock.calls[0]?.[1]).toMatchObject({
      $set: { status: JobStatus.PENDING, nextRunAt: new Date("2026-01-15T14:00:00.000Z") },
    });
  });

  it("looks for another scheduler with the same ID on the primary", async () => {
    const ctx = createMockContext();
    ctx.mockCollection.findOne.mockResolvedValueOnce(null);
    await new JobOwnership(ctx).findActiveInstanceJob();
    expect(ctx.mockCollection.findOne.mock.calls[0]?.[1]).toStrictEqual({
      readPreference: "primary",
      readConcern: { level: "local" },
    });
  });
});
