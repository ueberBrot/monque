import type { MongoBulkWriteError, MongoServerError, MongoServerSelectionError } from "mongodb";

interface DriverErrors {
  readonly MongoBulkWriteError: MongoBulkWriteError;
  readonly MongoServerError: MongoServerError;
  readonly MongoServerSelectionError: MongoServerSelectionError;
}

/** Compares names, because the connection can belong to another installed copy of the driver. */
export const isDriverError = <TName extends keyof DriverErrors>(
  error: unknown,
  name: TName,
): error is DriverErrors[TName] => error instanceof Error && error.name === name;
