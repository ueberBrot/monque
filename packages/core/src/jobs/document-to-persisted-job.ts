import type { Document, WithId } from "mongodb";

import type { PersistedJob } from "./types.js";

const OPTIONAL_JOB_FIELDS = [
  "lockedAt",
  "claimedBy",
  "claimId",
  "leaseExpiresAt",
  "lastHeartbeat",
  "heartbeatInterval",
  "failReason",
  "repeatInterval",
  "timezone",
  "uniqueKey",
] as const satisfies readonly (keyof PersistedJob)[];

type OptionalJobField = (typeof OPTIONAL_JOB_FIELDS)[number];

const copyOptionalField = <T, K extends OptionalJobField>(
  target: PersistedJob<T>,
  field: K,
  value: PersistedJob<T>[K],
): void => {
  target[field] = value;
};

/** Read a job. Optional fields that are not stored stay out of the result. */
export const documentToPersistedJob = <T = unknown>(doc: WithId<Document>): PersistedJob<T> => {
  // SAFETY: Monque wrote the document, and the caller vouches for the type of the payload. Values
  // are not validated, so jobs of earlier versions stay readable.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- The driver does not know the type of a document.
  const source = doc as PersistedJob<T>;

  const job: PersistedJob<T> = {
    _id: source._id,
    name: source.name,
    data: source.data,
    status: source.status,
    priority: source.priority ?? 0,
    nextRunAt: source.nextRunAt,
    failCount: source.failCount,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
  };

  for (const field of OPTIONAL_JOB_FIELDS) {
    if (source[field] !== undefined) {
      copyOptionalField(job, field, source[field]);
    }
  }

  return job;
};
