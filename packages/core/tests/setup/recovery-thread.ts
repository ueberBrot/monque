import { setTimeout as pauseFor } from "node:timers/promises";
import { workerData } from "node:worker_threads";
import { MongoClient } from "mongodb";

interface RecoveryThreadData {
  readonly uri: string;
  readonly db: string;
  readonly collection: string;
  /** The payload of the job that blocks the test, and then 1 when a later job is recovered. */
  readonly state: Int32Array;
}

// SAFETY: Only the test that blocks its event loop starts this thread.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node.js types the data of a thread as any.
const { uri, db, collection, state } = workerData as RecoveryThreadData;

const client = new MongoClient(uri, { directConnection: true });
const jobs = client.db(db).collection(collection);

/** Returns whether the claim of a job that waits behind the blocking one had expired. */
const recoverLateClaim = async (): Promise<boolean> => {
  const blocking = Atomics.load(state, 0);

  if (blocking === 0) {
    return false;
  }

  const { modifiedCount } = await jobs.updateOne(
    {
      status: "processing",
      data: { $gt: blocking },
      $expr: { $lte: ["$leaseExpiresAt", "$$NOW"] },
    },
    { $set: { status: "pending" }, $unset: { claimedBy: "", claimId: "", leaseExpiresAt: "" } },
  );

  return modifiedCount === 1;
};

// oxlint-disable-next-line eslint/no-await-in-loop -- Each attempt follows the one before.
while (!(await recoverLateClaim())) {
  // oxlint-disable-next-line eslint/no-await-in-loop -- Each attempt follows the one before.
  await pauseFor(20);
}

await client.close();

Atomics.store(state, 1, 1);

Atomics.notify(state, 1);
