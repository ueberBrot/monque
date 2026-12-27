import {
  AggregationTimeoutError,
  ConnectionError,
  InvalidCronError,
  InvalidCursorError,
  InvalidJobIdentifierError,
  InvalidJobPriorityError,
  InvalidJobQueryError,
  JobStateError,
  MonqueError,
  PayloadTooLargeError,
  SchedulerStateError,
  WorkerRegistrationError,
} from "@monque/core";
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

/** Expose the thrown error to `classify`. Anything else that was thrown stays the cause. */
export const classifyWith = <F extends MonqueError>(classify: (error: Error) => F) =>
  Effect.mapError((failure: Cause.UnknownError) =>
    classify(failure.cause instanceof Error ? failure.cause : failure),
  );

const common = (error: Error) =>
  error instanceof ConnectionError || error instanceof SchedulerStateError
    ? error
    : new ConnectionError("Scheduler operation failed", { cause: error });

// Options and run dates can fail with the base class.
const isBaseError = (error: Error): error is MonqueError & { readonly _tag: "MonqueError" } =>
  error instanceof MonqueError && error._tag === "MonqueError";

const base = (error: Error) => (isBaseError(error) ? error : common(error));

const name = (error: Error) => (error instanceof InvalidJobIdentifierError ? error : common(error));

const registration = (error: Error) =>
  error instanceof WorkerRegistrationError || isBaseError(error) ? error : name(error);

const intake = (error: Error) =>
  error instanceof InvalidJobPriorityError || error instanceof PayloadTooLargeError
    ? error
    : name(error);

const enqueue = (error: Error) => (isBaseError(error) ? error : intake(error));

const schedule = (error: Error) =>
  error instanceof InvalidCronError || error instanceof JobStateError ? error : intake(error);

const state = (error: Error) => (error instanceof JobStateError ? error : common(error));

const reschedule = (error: Error) => (isBaseError(error) ? error : state(error));

const priority = (error: Error) =>
  error instanceof InvalidJobPriorityError ? error : state(error);

const query = (error: Error) => (error instanceof InvalidJobQueryError ? error : common(error));

const cursor = (error: Error) => (error instanceof InvalidCursorError ? error : query(error));

const stats = (error: Error) => (error instanceof AggregationTimeoutError ? error : query(error));

/** The errors that each operation can return. Any other error becomes the cause of a `ConnectionError`. */
export const failure = {
  common,
  base,
  name,
  registration,
  enqueue,
  schedule,
  state,
  reschedule,
  priority,
  query,
  cursor,
  stats,
};
