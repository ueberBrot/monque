import { MongoServerError } from "mongodb";
import type { IndexDescription, WriteError } from "mongodb";

import { JobStatus } from "@/jobs";

import type { MonqueOptions } from "../types.js";

/** Allows one pending or processing job for each name and unique key. */
const UNIQUE_JOB_INDEX: IndexDescription = {
  key: { name: 1, uniqueKey: 1 },
  unique: true,
  partialFilterExpression: {
    uniqueKey: { $exists: true },
    status: { $in: [JobStatus.PENDING, JobStatus.PROCESSING] },
  },
};

/** The indexes for claims, listings and cleanup. */
export const jobIndexes = (retention: MonqueOptions["jobRetention"]): IndexDescription[] => {
  const indexes: IndexDescription[] = [
    { key: { status: 1, nextRunAt: 1 } },
    UNIQUE_JOB_INDEX,
    { key: { name: 1, status: 1 } },
    { key: { createdAt: -1, _id: -1 } },
    { key: { name: 1, createdAt: -1, _id: -1 } },
    { key: { status: 1, createdAt: -1, _id: -1 } },
    { key: { updatedAt: -1, _id: -1 } },
    { key: { nextRunAt: -1, _id: -1 } },
    // Heartbeats, and the check for another scheduler with the same ID.
    { key: { claimedBy: 1, status: 1 } },
    { key: { lastHeartbeat: 1, status: 1 } },
    // Finds the next due job of each name, whatever its priority.
    { key: { name: 1, status: 1, nextRunAt: 1, claimedBy: 1 } },
    // The sort order of a claim.
    { key: { name: 1, status: 1, priority: -1, nextRunAt: 1, _id: 1 } },
    { key: { status: 1, lockedAt: 1, lastHeartbeat: 1 } },
  ];

  if (retention) {
    indexes.push({
      key: { status: 1, updatedAt: 1 },
      partialFilterExpression: {
        status: { $in: [JobStatus.COMPLETED, JobStatus.FAILED] },
        updatedAt: { $exists: true },
      },
    });
  }

  if (retention?.cancelled !== undefined && retention.cancelled !== null) {
    indexes.push({
      key: { updatedAt: 1 },
      name: "monque_cancelled_retention",
      partialFilterExpression: { status: JobStatus.CANCELLED },
    });
  }

  return indexes.map((index) => ({ ...index, background: true }));
};

export const DUPLICATE_KEY = 11_000;

const isUniqueJobIndexPattern = (value: unknown): value is { name: 1; uniqueKey: 1 } => {
  if (typeof value !== "object" || value === null || !("name" in value)) {
    return false;
  }

  return (
    value.name === 1 &&
    "uniqueKey" in value &&
    value.uniqueKey === 1 &&
    Object.keys(value).length === 2
  );
};

export const isUniqueJobConflict = (error: unknown): error is MongoServerError =>
  error instanceof MongoServerError && isUniqueJobIndexPattern(error["keyPattern"]);

export const isUniqueJobBulkConflict = (error: WriteError): boolean => {
  const pattern: unknown = error.errInfo?.["keyPattern"];

  if (pattern !== undefined) {
    return isUniqueJobIndexPattern(pattern);
  }

  const [description, key] = error.errmsg?.split(" dup key: ", 2) ?? [];

  return (
    key !== undefined &&
    description !== undefined &&
    / index: name_1_uniqueKey_1(?: collation: \{.*\})?$/u.test(description)
  );
};
