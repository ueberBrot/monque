import { captureErrorStack } from "./capture-error-stack.js";
import { MonqueError } from "./monque-error.js";

/**
 * An operation on the jobs collection failed, for example because MongoDB is not reachable. `cause` has
 * the original error.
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
