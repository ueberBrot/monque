import type { Collection, ObjectId } from "mongodb";

import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import { CLAIM_CLEANUP_FIELDS } from "@/scheduler/services/job-ownership.js";

/** Require a database result or observed event before checking its fields. */
export const requireValue = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) {
    throw new Error("Expected a database result or observed value");
  }

  return value;
};

/** Make a claim expire now, as if its owner stopped renewing it. */
export const expireLease = async (collection: Collection<Job>, _id: ObjectId): Promise<void> => {
  await collection.updateOne({ _id }, { $set: { leaseExpiresAt: new Date(0) } });
};

/** Return a claimed job to pending, as recovery does, without waiting for its lease to expire. */
export const recoverClaim = async (collection: Collection<Job>, _id: ObjectId): Promise<void> => {
  await collection.updateOne(
    { _id },
    { $set: { status: JobStatus.PENDING }, $unset: CLAIM_CLEANUP_FIELDS },
  );
};
