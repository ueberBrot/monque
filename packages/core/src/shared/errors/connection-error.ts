import { captureErrorStack } from "./capture-error-stack.js";
import { MonqueError } from "./monque-error.js";

/**
 * MongoDB failed, or the scheduler is not initialized or already disposed. `cause` has the error
 * of the driver.
 *
 * @example
 * ```typescript
 * try {
 *   await monque.enqueue('job', data);
 * } catch (error) {
 *   if (error instanceof ConnectionError) {
 *     logger.error('Job not stored', error.cause);
 *   }
 * }
 * ```
 */
export class ConnectionError extends MonqueError {
  override readonly _tag = "ConnectionError";
  constructor(
    message: string,
    options?: {
      cause?: Error;
    },
  ) {
    super(message);
    this.name = "ConnectionError";

    if (options?.cause) {
      this.cause = options.cause;
    }

    captureErrorStack(this, ConnectionError);
  }
}
