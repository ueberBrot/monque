import { MonqueError } from "./monque-error.js";

/**
 * The scheduler cannot do this now: it is disposed, another active scheduler has the same
 * `schedulerInstanceId`, or its first call is in a transaction, see `initialize()`.
 */
export class SchedulerStateError extends MonqueError {
  override readonly _tag = "SchedulerStateError";
  constructor(message: string) {
    super(message);
    this.name = "SchedulerStateError";
  }
}
