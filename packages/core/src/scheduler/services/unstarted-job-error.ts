/**
 * The handler of a job did not run, so the job uses no attempt. The cause is an error to report. A
 * shutdown and a job that another scheduler recovered have none.
 */
export class UnstartedJobError extends Error {
  // oxlint-disable-next-line unicorn/custom-error-definition -- Telemetry reports this name as interrupted.
  override readonly name = "AbortError";
}
