/**
 * The handler of a job did not run, because its claim is lost. The cause is the error of the renewal,
 * and without one another scheduler has the job.
 */
export class LostClaimError extends Error {
  // oxlint-disable-next-line unicorn/custom-error-definition -- Telemetry reports this name as interrupted.
  override readonly name = "AbortError";
}
