import type { JobReference } from "@monque/core";

import { appendJobMetadata, nameOf } from "./append-job-metadata.js";
import type { CronDecoratorOptions, JobDecoratorTarget, MethodOf } from "./types.js";

/**
 * Registers a method as a worker. Each start of the application adds its recurring job, or changes the
 * existing one to the options of the decorator.
 *
 * @param pattern - Cron expression with five fields, or a name such as `@daily`
 * @param options - Job name, schedule options and worker options
 *
 * @example
 * ```typescript
 * @JobController("report")
 * class ReportJobs {
 *   @Cron("0 9 * * *", { name: "daily", timezone: "UTC" })
 *   async createDailyReport() {
 *     // ...
 *   }
 * }
 * ```
 */
export function Cron<Name extends JobReference<null> = string>(
  pattern: string,
  options?: CronDecoratorOptions<Name>,
): MethodOf<Name>;
export function Cron(pattern: string, options: CronDecoratorOptions = {}) {
  return (target: JobDecoratorTarget, method: string | symbol): void => {
    appendJobMetadata(target, {
      pattern,
      method,
      ...nameOf(options.name === undefined || options.name === "" ? String(method) : options.name),
      opts: options,
    });
  };
}
