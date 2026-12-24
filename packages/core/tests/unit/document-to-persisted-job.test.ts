import { fromAny } from "@total-typescript/shoehorn";
import * as fc from "fast-check";
import type { Document, WithId } from "mongodb";
import { assert, describe, expect, it } from "vite-plus/test";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import { JobFactory } from "@tests/factories";
import { objectId } from "@tests/factories/arbitrary.js";

describe(documentToPersistedJob, () => {
  it("copies only known fields and preserves inherited optional values", () => {
    const original = JobFactory.build();
    const doc: WithId<Document> = { ...original, claimId: undefined, internalOnly: "ignored" };
    let reads = 0;
    Object.setPrototypeOf(doc, {
      get lockedAt() {
        reads += 1;

        return null;
      },
    });
    expect({
      documentToPersistedJobDoc: documentToPersistedJob(doc),
      reads,
    }).toStrictEqual({
      documentToPersistedJobDoc: { ...original, lockedAt: null },
      reads: 2,
    });
  });

  it("preserves explicit null values for nullable fields", () => {
    const original = JobFactory.build({
      lockedAt: null,
      claimedBy: null,
      lastHeartbeat: null,
    });

    const doc = fromAny<WithId<Document>, unknown>(original);
    expect(documentToPersistedJob(doc)).toStrictEqual(original);
  });

  it("maps every populated field and preserves reference identity", async () => {
    const payload = fc.record({
      orderId: fc.string({ unit: "binary" }),
      items: fc.array(fc.string({ unit: "binary" })),
      total: fc.double({ noNaN: true, noDefaultInfinity: true }),
    });

    await fc.assert(
      fc.property(objectId(), payload, (_id, data) => {
        const now = new Date();

        const doc = JobFactory.build({
          data,
          _id,
          status: JobStatus.PROCESSING,
          failCount: 3,
          createdAt: now,
          updatedAt: now,
          lockedAt: now,
          claimedBy: "instance-1",
          claimId: "claim-1",
          leaseExpiresAt: now,
          lastHeartbeat: now,
          heartbeatInterval: 5000,
          failReason: "timeout",
          repeatInterval: "0 * * * *",
          timezone: "Europe/Berlin",
          uniqueKey: "dedup-key",
        });

        const result = documentToPersistedJob<typeof data>({ ...doc });
        assert.deepStrictEqual(result, doc);
        assert.strictEqual(result.data, data);
        assert.strictEqual(result.leaseExpiresAt, now);
      }),
    );
  });
});
