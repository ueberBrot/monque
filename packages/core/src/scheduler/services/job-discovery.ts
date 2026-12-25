import type { Collection } from "mongodb";

import type { EmitEvent } from "@/events";
import { JobStatus } from "@/jobs";
import { toError } from "@/shared";

import type { MonqueClock } from "../types.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";

const DISCOVERY_READ_OPTIONS = {
  readPreference: "primary",
  readConcern: { level: "local" },
} as const;

/** No claim finds a job without a date, for example one that another program stored. */
const PENDING_WITH_DATE = { status: JobStatus.PENDING, nextRunAt: { $type: "date" } } as const;

interface DiscoveryContext {
  readonly collection: Collection;
  readonly clock: Pick<MonqueClock, "now">;
  readonly emit: EmitEvent;
  readonly notifyObservedJob: NotifyPendingJob;
}

const hasSimpleCollation = (value: unknown): value is { locale: "simple" } =>
  typeof value === "object" && value !== null && "locale" in value && value.locale === "simple";

/** Finds the names that have due jobs, and when the next job becomes due. */
export class JobDiscovery {
  private exactNames: Promise<boolean> | null = null;
  private readonly ctx: DiscoveryContext;
  constructor(ctx: DiscoveryContext) {
    this.ctx = ctx;
  }
  /**
   * Whether the collection compares names exactly. With another collation, one worker name can match
   * several stored names. Polls share one read, also if it fails.
   */
  async matchesNamesExactly(signal: AbortSignal): Promise<boolean> {
    this.exactNames ??= this.readCollation(signal);

    return await this.exactNames;
  }
  /** The names that have a due job, or all names if the read fails. An aborted read finds none. */
  async findDue(names: ReadonlySet<string>, signal: AbortSignal): Promise<ReadonlySet<string>> {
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
        { ...PENDING_WITH_DATE, name },
        {
          ...DISCOVERY_READ_OPTIONS,
          projection: { _id: 0, nextRunAt: 1 },
          sort: { nextRunAt: 1 },
          signal,
        },
      );

      if (job && !signal.aborted) {
        this.ctx.notifyObservedJob(name, job.nextRunAt);
      }
    } catch (error) {
      if (!signal.aborted) {
        this.ctx.emit("job:error", { error: toError(error) });
      }
    }
  }
  private async readCollation(signal: AbortSignal): Promise<boolean> {
    try {
      const options = await this.ctx.collection.options({ readPreference: "primary" });
      const collation: unknown = options["collation"];

      if (!signal.aborted) {
        return collation === undefined || collation === null || hasSimpleCollation(collation);
      }
    } catch (error) {
      if (!signal.aborted) {
        // Later polls use this answer, also if a listener throws.
        this.exactNames = Promise.resolve(false);
        this.ctx.emit("job:error", { error: toError(error) });

        return false;
      }
    }

    // The collection can be another one when the next run starts.
    this.exactNames = null;

    return false;
  }
  private async readDueNames(
    names: ReadonlySet<string>,
    signal: AbortSignal,
  ): Promise<ReadonlySet<string>> {
    // The comparison uses the collation of the collection, so it finds the workers of a stored name.
    const workers = (await this.matchesNamesExactly(signal))
      ? ["$_id"]
      : { $filter: { input: { $literal: [...names] }, cond: { $eq: ["$$this", "$_id"] } } };

    const pending = await this.ctx.collection
      .aggregate<{ worker: string; nextRunAt: Date }>(
        [
          { $match: { ...PENDING_WITH_DATE, name: { $in: [...names] } } },
          { $sort: { name: 1, nextRunAt: 1 } },
          { $group: { _id: "$name", nextRunAt: { $first: "$nextRunAt" } } },
          { $project: { _id: 0, nextRunAt: 1, worker: workers } },
          { $unwind: "$worker" },
        ],
        { ...DISCOVERY_READ_OPTIONS, signal },
      )
      .toArray();

    signal.throwIfAborted();

    const now = this.ctx.clock.now();
    const nextRuns = new Map(pending.map(({ worker, nextRunAt }) => [worker, nextRunAt]));
    const dueNames = new Set<string>();

    for (const name of names) {
      const nextRunAt = nextRuns.get(name);

      // MongoDB can store dates that are NaN in JavaScript, so let a claim decide about those.
      if (nextRunAt && nextRunAt.getTime() > now) {
        this.ctx.notifyObservedJob(name, nextRunAt);
      } else if (nextRunAt) {
        dueNames.add(name);
      }
    }

    return dueNames;
  }
}
