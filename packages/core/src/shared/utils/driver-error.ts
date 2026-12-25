import type { MongoBulkWriteError, MongoServerError, MongoServerSelectionError } from "mongodb";

interface DriverErrors {
  readonly MongoBulkWriteError: MongoBulkWriteError;
  readonly MongoServerError: MongoServerError;
  readonly MongoServerSelectionError: MongoServerSelectionError;
}

/** A later attempt can work after these errors, because MongoDB did not answer. */
const OUTAGE_ERRORS = new Set([
  "MongoNetworkError",
  "MongoNetworkTimeoutError",
  "MongoPoolClearedError",
  "MongoServerSelectionError",
  "MongoWaitQueueTimeoutError",
  "PoolClearedOnNetworkError",
]);

/** Compares names, because the connection can belong to another installed copy of the driver. */
export const isDriverError = <TName extends keyof DriverErrors>(
  error: unknown,
  name: TName,
): error is DriverErrors[TName] => error instanceof Error && error.name === name;

const hasRetryLabel = (error: Error): boolean =>
  "errorLabels" in error &&
  Array.isArray(error.errorLabels) &&
  error.errorLabels.includes("RetryableWriteError");

/** Whether no MongoDB server could take the command, for example during a failover. */
export const isOutage = (error: unknown): error is Error =>
  error instanceof Error && (OUTAGE_ERRORS.has(error.name) || hasRetryLabel(error));
