import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Monque } from "@monque/core";
import { BSON, MongoClient } from "mongodb";

const { MONQUE_VERIFY_SCRATCH: scratch, MONQUE_VERIFY_URI: uri } = process.env;

assert.ok(scratch !== undefined && uri !== undefined, "Missing scratch directory or MongoDB URI");

const client = new MongoClient(uri, { directConnection: true });

try {
  await client.connect();
  const db = client.db("upgrade");
  const jobs = db.collection("monque_jobs");
  const monque = new Monque(db);
  await monque.initialize();

  await monque.enqueue(
    "legacy-future",
    { preserved: true },
    { runAt: new Date(Date.now() + 86_400_000) },
  );

  const lease = {
    claimedBy: "previous-instance",
    claimId: "previous-claim",
    lockedAt: new Date(),
    lastHeartbeat: new Date(),
  };

  await Promise.all(
    [
      { status: "completed", failCount: 0 },
      { status: "failed", failCount: 2 },
      { status: "cancelled", failCount: 0 },
      { status: "processing", failCount: 0, ...lease },
    ].map(async (state) => {
      const job = await monque.enqueue(`legacy-${state.status}`, { preserved: state.status });
      await jobs.updateOne({ _id: job._id }, { $set: state });
    }),
  );

  await monque.stop();
  await writeFile(
    path.join(scratch, "legacy.json"),
    BSON.EJSON.stringify({ jobs: await jobs.find().toArray(), indexes: await jobs.indexes() }),
  );
} finally {
  await client.close();
}
