import { captureErrorStack } from "./capture-error-stack.js";
import { MonqueError } from "./monque-error.js";

/**
 * The scheduler cannot do this now: it is not initialized, it is disposed, or another active
 * scheduler has the same `schedulerInstanceId`.
 */
export class SchedulerStateError extends MonqueError {
  override readonly _tag = "SchedulerStateError";
  constructor(message: string) {
    super(message);
    this.name = "SchedulerStateError";
    captureErrorStack(this, SchedulerStateError);
  }
}
