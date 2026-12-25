import { ConnectionError } from "../errors/connection-error.js";
import { toError } from "./error.js";

/** Wrap what a database operation threw, for example `toConnectionError("cancel job", error)`. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- JavaScript can throw any value.
export const toConnectionError = (action: string, thrown: unknown): ConnectionError => {
  const cause = toError(thrown);

  return new ConnectionError(`Failed to ${action}: ${cause.message}`, { cause });
};
