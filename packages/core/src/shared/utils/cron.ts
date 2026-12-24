import { CronExpressionParser } from "cron-parser";
import type { CronExpressionOptions } from "cron-parser";

import { InvalidCronError } from "../errors/invalid-cron-error.js";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- JavaScript can throw any value.
const handleCronParseError = (expression: string, error: unknown): never => {
  const errorMessage = error instanceof Error ? error.message : "Unknown parsing error";
  throw new InvalidCronError(
    expression,
    `Invalid cron expression "${expression}": ${errorMessage}. ` +
      'Expected 5-field format: "minute hour day-of-month month day-of-week" or predefined expression (e.g. @daily). ' +
      'Example: "0 9 * * 1" (every Monday at 9am)',
    { cause: error },
  );
};

const parseCronExpression = (expression: string, options?: CronExpressionOptions) => {
  if (expression.trim().length === 0) {
    throw new Error("Cron expression must not be empty");
  }

  return CronExpressionParser.parse(expression, options);
};

/**
 * Calculate the next date of a cron expression after `currentDate`.
 *
 * @param expression - Five fields (minute, hour, day of month, month, day of week), or an expression
 * such as `@daily`
 * @param currentDate - Defaults to now
 * @param timezone - IANA timezone. Defaults to the timezone of the server
 * @throws {InvalidCronError} If the expression or the timezone is not valid
 *
 * @example Next Monday at 9:00 in Berlin
 * ```typescript
 * const nextRun = getNextCronDate('0 9 * * 1', new Date(), 'Europe/Berlin');
 * ```
 */
export const getNextCronDate = (
  expression: string,
  currentDate?: Date,
  timezone?: string,
): Date => {
  if (timezone !== undefined) {
    try {
      if (timezone.startsWith("+") || timezone.startsWith("-")) {
        throw new RangeError("Fixed offsets are not IANA timezone identifiers");
      }

      // Intl rejects host-relative aliases such as Luxon's "local" and "system".
      Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch (error) {
      throw new InvalidCronError(
        expression,
        `Invalid timezone "${timezone}". Expected an IANA timezone such as "Europe/Berlin" or "UTC".`,
        { cause: error },
      );
    }
  }

  try {
    const options: CronExpressionOptions = { currentDate: currentDate ?? new Date() };

    if (timezone !== undefined) {
      options.tz = timezone;
    }

    const interval = parseCronExpression(expression, options);

    return interval.next().toDate();
  } catch (error) {
    return handleCronParseError(expression, error);
  }
};

/**
 * Reject a cron expression that `schedule()` cannot use.
 *
 * @param expression - Five fields (minute, hour, day of month, month, day of week), or an expression
 * such as `@daily`
 * @throws {InvalidCronError} If the expression is not valid
 */
export const validateCronExpression = (expression: string): void => {
  try {
    parseCronExpression(expression);
  } catch (error) {
    handleCronParseError(expression, error);
  }
};
