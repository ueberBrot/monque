import { ObjectId } from "mongodb";
import { describe, expect, it } from "vite-plus/test";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import type { PersistedJob } from "@/jobs";

const NOW = new Date("2025-01-01T10:30:00.000Z");

const required = {
  _id: new ObjectId(),
  name: "email",
  data: { orderId: "1" },
  status: JobStatus.PROCESSING,
  nextRunAt: NOW,
  failCount: 3,
  createdAt: NOW,
  updatedAt: NOW,
};

describe(documentToPersistedJob, () => {
  it("reads every field of a job, and no other field of the document", () => {
    const job: Required<PersistedJob> = {
      ...required,
      priority: 5,
      lockedAt: null,
      claimedBy: "instance-1",
      claimId: "claim-1",
      leaseExpiresAt: NOW,
      lastHeartbeat: NOW,
      heartbeatInterval: 5000,
      failReason: "timeout",
      repeatInterval: "0 * * * *",
      timezone: "Europe/Berlin",
      uniqueKey: "dedup-key",
    };

    expect(documentToPersistedJob({ ...job, internalOnly: "ignored" })).toStrictEqual(job);
  });

  it("reads a job without optional fields, and gives it priority 0", () => {
    expect(documentToPersistedJob(required)).toStrictEqual({ ...required, priority: 0 });
  });
});
