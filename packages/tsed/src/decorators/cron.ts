import type { CronDecoratorOptions, CronMetadata, JobDecoratorTarget } from "@/decorators/types.js";

import { appendJobMetadata } from "./append-job-metadata.js";

/**
 * Registers a method as a worker, and adds its recurring job when the application starts.
 *
 * Set a `uniqueKey`. Without it, every start of the application adds another recurring job.
 *
 * @param pattern - Cron expression with five fields, or a name such as `@daily`
 * @param options - Job name, schedule options and worker options
 *
 * @example
 * ```typescript
 * @JobController("report")
 * class ReportJobs {
 *   @Cron("0 9 * * *", { name: "daily", timezone: "UTC", uniqueKey: "report.daily" })
 *   async createDailyReport() {
 *     // ...
 *   }
 * }
 * ```
 */
export const Cron = function Cron(
  pattern: string,
  options?: CronDecoratorOptions,
): MethodDecorator {
  return <T>(
    target: JobDecoratorTarget,
    propertyKey: string | symbol,
    _descriptor: TypedPropertyDescriptor<T>,
  ): void => {
    const cronMetadata: CronMetadata = {
      pattern,
      name: options?.name === undefined || options.name === "" ? String(propertyKey) : options.name,
      method: propertyKey,
      opts: options ?? {},
    };

    appendJobMetadata(target, cronMetadata);
  };
};
