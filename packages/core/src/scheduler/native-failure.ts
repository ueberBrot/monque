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
  WorkerRegistrationError,
} from "@/shared";

const connection = (error: Error) =>
  error instanceof ConnectionError
    ? error
    : new ConnectionError("Scheduler operation failed", { cause: error });

// Options, run dates and synchronous listeners can fail with the base class.
const isBaseError = (error: Error): error is MonqueError & { readonly _tag: "MonqueError" } =>
  error instanceof MonqueError && error._tag === "MonqueError";

const base = (error: Error) => (isBaseError(error) ? error : connection(error));

const name = (error: Error) =>
  error instanceof InvalidJobIdentifierError ? error : connection(error);

const registration = (error: Error) =>
  error instanceof WorkerRegistrationError || isBaseError(error) ? error : name(error);

const intake = (error: Error) =>
  error instanceof InvalidJobPriorityError || error instanceof PayloadTooLargeError
    ? error
    : name(error);

const enqueue = (error: Error) => (isBaseError(error) ? error : intake(error));

const schedule = (error: Error) => (error instanceof InvalidCronError ? error : intake(error));

const state = (error: Error) => (error instanceof JobStateError ? error : base(error));

const priority = (error: Error) =>
  error instanceof InvalidJobPriorityError ? error : state(error);

const query = (error: Error) => (error instanceof InvalidJobQueryError ? error : connection(error));

const bulk = (error: Error) => (isBaseError(error) ? error : query(error));

const cursor = (error: Error) => (error instanceof InvalidCursorError ? error : query(error));

const stats = (error: Error) => (error instanceof AggregationTimeoutError ? error : query(error));

/** Preserve expected domain errors at the native boundary and retain driver errors as causes. */
export const nativeFailure = {
  connection,
  base,
  name,
  registration,
  intake,
  enqueue,
  schedule,
  state,
  priority,
  query,
  bulk,
  cursor,
  stats,
};
