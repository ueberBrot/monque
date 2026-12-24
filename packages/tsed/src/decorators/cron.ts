import type { CronDecoratorOptions, CronMetadata, JobDecoratorTarget } from "@/decorators/types.js";

import { appendJobMetadata } from "./append-job-metadata.js";

/**
 * Method decorator that registers a method as a scheduled cron job.
 *
 * @param pattern - Cron expression (e.g., "* * * * *", "@daily")
 * @param options - Job name, schedule options and worker options
 *
 * @example
 * ```typescript
 * @JobController()
 * class ReportJobs {
 *   @Cron("@daily", { timezone: "UTC" })
 *   async generateDailyReport() {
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
      // Default name to method name if not provided
      name: options?.name === undefined || options.name === "" ? String(propertyKey) : options.name,
      method: propertyKey,
      opts: options ?? {},
    };

    appendJobMetadata(target, cronMetadata);
  };
};
