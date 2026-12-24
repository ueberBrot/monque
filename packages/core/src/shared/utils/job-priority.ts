import { InvalidJobPriorityError } from "../errors/invalid-job-priority-error.js";

/** Undefined means the default priority. */
export const validateJobPriority = (priority: number | undefined): void => {
  if (priority !== undefined && !Number.isSafeInteger(priority)) {
    throw new InvalidJobPriorityError();
  }
};
