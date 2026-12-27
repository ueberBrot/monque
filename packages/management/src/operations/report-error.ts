import type { ManagementOptions } from "./types.js";

/** The API stops the work of a client that is gone, so an error after that is no failure. */
export const reportError = async function reportError<TContext>(
  options: ManagementOptions<TContext>,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- A hook or a scheduler can throw any value.
  error: unknown,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (signal?.aborted === true) {
    return;
  }

  if (!options.onError) {
    console.error(error);

    return;
  }

  try {
    await options.onError(error);
  } catch (reportingError) {
    console.error(error, reportingError);
  }
};
