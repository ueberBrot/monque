import { setTimeout as pauseFor } from "node:timers/promises";
import { workerData } from "node:worker_threads";
import { MongoClient } from "mongodb";

interface RecoveryThreadData {
  readonly uri: string;
  readonly db: string;
  readonly collection: string;
  /** The payload of the job that blocks the test, 0 if none does, or -1 after the recovery. */
  readonly state: Int32Array;
}

// SAFETY: Only the test that blocks its event loop starts this thread.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Node.js types the data of a thread as any.
const { uri, db, collection, state } = workerData as RecoveryThreadData;

const client = new MongoClient(uri, { directConnection: true });
const jobs = client.db(db).collection(collection);

const answer = (value: number): void => {
  Atomics.store(state, 0, value);
  Atomics.notify(state, 0);
};

/** Recover a job that waits behind the blocking one, once its lease is over. */
const recoverLateClaim = async (blocking: number): Promise<void> => {
  const waiting = { status: "processing", data: { $gt: blocking } };

  const { modifiedCount } = await jobs.updateOne(
    { ...waiting, $expr: { $lte: ["$leaseExpiresAt", "$$NOW"] } },
    { $set: { status: "pending" }, $unset: { claimedBy: "", claimId: "", leaseExpiresAt: "" } },
  );

  if (modifiedCount === 1) {
    answer(-1);
  } else if ((await jobs.countDocuments(waiting)) === 0) {
    answer(0);
  }
};

while (Atomics.load(state, 0) !== -1) {
  const blocking = Atomics.load(state, 0);

  if (blocking > 0) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Each attempt follows the one before.
    await recoverLateClaim(blocking);
  }

  // oxlint-disable-next-line eslint/no-await-in-loop -- Each attempt follows the one before.
  await pauseFor(20);
}

await client.close();
