import { CronExpressionParser } from "cron-parser";

import { InvalidCronError } from "../errors/invalid-cron-error.js";
import { toError } from "./error.js";

const HOURS_PER_DAY = 24;
const MS_PER_MINUTE = 60_000;

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- JavaScript can throw any value.
const handleCronParseError = (expression: string, error: unknown): never => {
  throw new InvalidCronError(
    expression,
    `Invalid cron expression "${expression}": ${toError(error).message}. ` +
      'Expected 5-field format: "minute hour day-of-month month day-of-week" or predefined expression (e.g. @daily). ' +
      'Example: "0 9 * * 1" (every Monday at 9am)',
    { cause: error },
  );
};

/**
 * The parser accepts more than five fields and less, and it replaces `H` with another random value
 * each time.
 */
const assertSupported = (expression: string): void => {
  const trimmed = expression.trim();

  if (trimmed.startsWith("@") && trimmed !== "@secondly") {
    return;
  }

  if (trimmed.split(/\s+/u).length !== 5) {
    throw new Error("The expression must have five fields");
  }

  // `THU` is the only name with this letter.
  if (/(?<!T)H/iu.test(trimmed)) {
    throw new Error("`H` is not supported");
  }
};

const validateTimezone = (expression: string, timezone: string): void => {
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
};

/**
 * Calculate the next date of a stored job. Earlier versions stored expressions that
 * `getNextCronDate()` rejects, and these jobs must continue.
 */
export const getNextStoredCronDate = (
  expression: string,
  currentDate: Date,
  timezone?: string | null,
): Date => {
  // A stored job can also hold null here.
  const tz = timezone ?? undefined;

  if (tz !== undefined) {
    validateTimezone(expression, tz);
  }

  try {
    const cron = CronExpressionParser.parse(expression, {
      currentDate,
      ...(tz !== undefined && { tz }),
    });

    let next = cron.next();

    if (cron.fields.hour.values.length === HOURS_PER_DAY) {
      return next.toDate();
    }

    // The parser can return the second occurrence of a local time that the clock change repeats.
    let shift = next.getRepeatedTimeShift();

    while (shift > 0) {
      const firstOccurrence = new Date(next.getTime() - shift * MS_PER_MINUTE);

      if (firstOccurrence > currentDate) {
        return firstOccurrence;
      }

      next = cron.next();
      shift = next.getRepeatedTimeShift();
    }

    return next.toDate();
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
    assertSupported(expression);
    CronExpressionParser.parse(expression);
  } catch (error) {
    handleCronParseError(expression, error);
  }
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
  currentDate: Date = new Date(),
  timezone?: string,
): Date => {
  validateCronExpression(expression);

  return getNextStoredCronDate(expression, currentDate, timezone);
};
