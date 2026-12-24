import { captureErrorStack } from "./capture-error-stack.js";

/**
 * Base error class for all Monque-related errors.
 *
 * @example
 * ```typescript
 * try {
 *   await monque.enqueue('job', data);
 * } catch (error) {
 *   if (error instanceof MonqueError) {
 *     console.error('Monque error:', error.message);
 *   }
 * }
 * ```
 */
export class MonqueError extends Error {
  readonly _tag: string = "MonqueError";
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "MonqueError";
    captureErrorStack(this, MonqueError);
  }
}
