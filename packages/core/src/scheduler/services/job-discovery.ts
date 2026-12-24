import type { Collection } from "mongodb";

import { JobStatus } from "@/jobs";
import { toError } from "@/shared";

import type { MonqueClock } from "../types.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";
import type { EmitEvent } from "./types.js";

const DISCOVERY_READ_OPTIONS = {
  readPreference: "primary",
  readConcern: { level: "local" },
} as const;

interface DiscoveryContext {
  readonly collection: Collection;
  readonly clock: Pick<MonqueClock, "now">;
  readonly emit: EmitEvent;
  readonly notifyPendingJob: NotifyPendingJob;
}

const hasSimpleCollation = (value: unknown): value is { locale: "simple" } =>
  typeof value === "object" && value !== null && "locale" in value && value.locale === "simple";

/**
 * Finds the names that have due jobs, and when the next job becomes due. It only saves claims: if a
 * read fails, the scheduler tries to claim a job for every name.
 */
export class JobDiscovery {
  private binaryNameMatching: boolean | undefined;
  private readonly ctx: DiscoveryContext;
  constructor(ctx: DiscoveryContext) {
    this.ctx = ctx;
  }
  /** The names that can have a due job, also unknown ones. An aborted read finds none. */
  async discoverDue(
    names: ReadonlySet<string>,
    targetNames: ReadonlySet<string> | undefined,
    signal: AbortSignal,
  ): Promise<ReadonlySet<string>> {
    const binaryNameMatching = await this.usesBinaryNameMatching(signal);

    if (signal.aborted) {
      return new Set();
    }

    // With another collation, one worker name can match several stored names. Only a claim knows.
    if (!binaryNameMatching) {
      return names;
    }

    if (targetNames) {
      return targetNames;
    }

    try {
      return await this.readDueNames(names, signal);
    } catch (error) {
      if (signal.aborted) {
        return new Set();
      }

      this.ctx.emit("job:error", { error: toError(error) });

      return names;
    }
  }
  /** Schedule a wakeup for the next job of this name. */
  async notifyNextRun(name: string, signal: AbortSignal): Promise<void> {
    try {
      const job = await this.ctx.collection.findOne<{ nextRunAt: Date }>(
        { name, status: JobStatus.PENDING },
        {
          ...DISCOVERY_READ_OPTIONS,
          projection: { _id: 0, nextRunAt: 1 },
          sort: { nextRunAt: 1 },
          signal,
        },
      );

      if (job && !signal.aborted) {
        this.ctx.notifyPendingJob(name, job.nextRunAt);
      }
    } catch (error) {
      if (!signal.aborted) {
        this.ctx.emit("job:error", { error: toError(error) });
      }
    }
  }
  private async readDueNames(
    names: ReadonlySet<string>,
    signal: AbortSignal,
  ): Promise<ReadonlySet<string>> {
    const pending = await this.ctx.collection
      .aggregate<{ _id: string; nextRunAt: Date }>(
        [
          { $match: { name: { $in: [...names] }, status: JobStatus.PENDING } },
          { $sort: { name: 1, nextRunAt: 1 } },
          { $group: { _id: "$name", nextRunAt: { $first: "$nextRunAt" } } },
        ],
        { ...DISCOVERY_READ_OPTIONS, signal },
      )
      .toArray();

    signal.throwIfAborted();

    const now = this.ctx.clock.now();
    const dueNames = new Set<string>();

    for (const { _id: name, nextRunAt } of pending) {
      // MongoDB can store dates that are NaN in JavaScript, so let a claim decide about those.
      if (nextRunAt.getTime() > now) {
        this.ctx.notifyPendingJob(name, nextRunAt);
      } else {
        dueNames.add(name);
      }
    }

    return dueNames;
  }
  /** Whether the collection compares names exactly. Reads this once. */
  private async usesBinaryNameMatching(signal: AbortSignal): Promise<boolean> {
    if (this.binaryNameMatching === undefined) {
      try {
        const options = await this.ctx.collection.options({ readPreference: "primary" });

        // The collection can be another one by the time the next run reads it.
        if (signal.aborted) {
          return false;
        }

        const collation: unknown = options["collation"];
        this.binaryNameMatching =
          collation === undefined || collation === null || hasSimpleCollation(collation);
      } catch (error) {
        if (signal.aborted) {
          return false;
        }

        // Do not repeat a failed read in every poll.
        this.binaryNameMatching = false;
        this.ctx.emit("job:error", { error: toError(error) });
      }
    }

    return this.binaryNameMatching;
  }
}
