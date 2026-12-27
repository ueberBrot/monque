import type { ClientSession } from "mongodb";

import { SchedulerStateError, toConnectionError } from "@/shared";

/**
 * Resolves when the scheduler can use the database. Every operation calls this before its first
 * command, after it read its arguments, so the caller can change them in the meantime.
 */
export type EnsureReady = (session?: ClientSession) => Promise<void>;

interface InitializationDependencies {
  /** Create the indexes and recover jobs. */
  readonly run: () => Promise<void>;
  /** Throws if the scheduler is disposed. */
  readonly assertLive: () => void;
}

/** Initializes the scheduler on its first use. After a failure, the next use tries again. */
export class Initialization {
  private readonly ctx: InitializationDependencies;
  private ready = false;
  private attempt: Promise<void> | null = null;
  constructor(ctx: InitializationDependencies) {
    this.ctx = ctx;
  }
  get done(): boolean {
    return this.ready;
  }
  /** Wait for the running attempt, if there is one. Never rejects. */
  async settled(): Promise<void> {
    await Promise.allSettled([this.attempt]);
  }
  async ensure(session?: ClientSession): Promise<void> {
    if (this.ready) {
      return;
    }

    this.ctx.assertLive();

    if (session?.inTransaction() === true) {
      throw new SchedulerStateError(
        "The first call of a scheduler initializes it, which is not possible in a transaction. " +
          "Call initialize() before the transaction.",
      );
    }

    // Every call waits for the same promise, so the calls continue in their order.
    await (this.attempt ?? this.begin());
    // `dispose()` can come between the end of the attempt and this line.
    this.ctx.assertLive();
  }
  // oxlint-disable-next-line typescript/promise-function-async -- An async method would wrap the shared promise, and the first call would continue last.
  private begin(): Promise<void> {
    const completion: PromiseWithResolvers<void> = Promise.withResolvers();
    this.attempt = completion.promise;
    // Publish it before the instrumentation can call `dispose()`, which waits for it.
    completion.resolve(this.initialize());

    return completion.promise;
  }
  private async initialize(): Promise<void> {
    try {
      await this.ctx.run();
      this.ctx.assertLive();
      this.ready = true;
    } catch (error) {
      if (error instanceof SchedulerStateError) {
        throw error;
      }

      throw toConnectionError("initialize Monque", error);
    } finally {
      this.attempt = null;
    }
  }
}
