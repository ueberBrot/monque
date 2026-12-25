import type { Job } from "@/jobs";

import { captureErrorStack } from "./capture-error-stack.js";
import { MonqueError } from "./monque-error.js";

/**
 * Payload of `scheduler:error` when jobs still run after `shutdownTimeout`. `incompleteJobs` lists them.
 *
 * @example
 * ```typescript
 * monque.on('scheduler:error', ({ error }) => {
 *   if (error instanceof ShutdownTimeoutError) {
 *     console.error('Incomplete jobs:', error.incompleteJobs.length);
 *   }
 * });
 * ```
 */
export class ShutdownTimeoutError extends MonqueError {
  override readonly _tag = "ShutdownTimeoutError";
  public readonly incompleteJobs: Job[];
  constructor(message: string, incompleteJobs: Job[]) {
    super(message);
    this.incompleteJobs = incompleteJobs;
    this.name = "ShutdownTimeoutError";
    captureErrorStack(this, ShutdownTimeoutError);
  }
}
