import { MonqueError } from "./monque-error.js";

/** A priority supplied at runtime is not a signed JavaScript safe integer. */
export class InvalidJobPriorityError extends MonqueError {
  override readonly _tag = "InvalidJobPriorityError";
  constructor(options?: ErrorOptions) {
    super("Priority must be a signed safe integer", options);
    this.name = "InvalidJobPriorityError";
  }
}
