import { MonqueError } from "./monque-error.js";

/**
 * Error thrown when an invalid cron expression is provided.
 *
 * @example
 * ```typescript
 * try {
 *   await monque.schedule('report', null, { cron: 'invalid', uniqueKey: 'report' });
 * } catch (error) {
 *   if (error instanceof InvalidCronError) {
 *     console.error('Invalid expression:', error.expression);
 *   }
 * }
 * ```
 */
export class InvalidCronError extends MonqueError {
  override readonly _tag = "InvalidCronError";
  public readonly expression: string;
  constructor(expression: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.expression = expression;
    this.name = "InvalidCronError";
  }
}
