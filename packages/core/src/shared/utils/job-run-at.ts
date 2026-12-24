import { MonqueError } from "../errors/monque-error.js";

/** The driver would store an invalid Date as a time in the past, so the job would run at once. */
export const validateJobRunAt = (runAt: Date): void => {
  if (!(runAt instanceof Date) || Number.isNaN(runAt.getTime())) {
    throw new MonqueError("runAt must be a valid Date");
  }
};
