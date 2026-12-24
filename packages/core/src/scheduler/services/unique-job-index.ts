import { MongoServerError } from "mongodb";
import type { WriteError } from "mongodb";

export const DUPLICATE_KEY = 11_000;

/** The index that allows one pending or processing job for each name and unique key. */
export const isUniqueJobIndexPattern = (value: unknown): value is { name: 1; uniqueKey: 1 } => {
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
