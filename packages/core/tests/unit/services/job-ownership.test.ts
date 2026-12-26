import { fromPartial } from "@total-typescript/shoehorn";
import { MongoServerSelectionError } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { createMockContext, JobFactoryHelpers } from "@tests/factories";
import { fromOtherDriver } from "@tests/setup/foreign-driver.js";

const RETRY = { maxAttempts: 3, baseRetryInterval: 1000 };

// The integration tests check claims and results against MongoDB.
describe(JobOwnership, () => {
  it("does not repeat a release if the driver found no server", async () => {
    const ctx = createMockContext();
    const ownership = new JobOwnership(ctx);
    const failure = fromOtherDriver(new MongoServerSelectionError("No server", fromPartial({})));
    ctx.mockCollection.updateMany.mockRejectedValueOnce(failure);
    await expect(ownership.releaseClaims(["claim-1"])).rejects.toBe(failure);
    expect(ctx.mockCollection.updateMany).toHaveBeenCalledOnce();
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
