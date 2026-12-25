import { MongoBulkWriteError } from "mongodb";
import type { Collection, Document, Filter, ObjectId } from "mongodb";

import { reportError } from "@/events";
import type { EmitEvent } from "@/events";
import { JobStatus } from "@/jobs";
import type { BulkOperationResult } from "@/jobs";
import { isNonEmptyName } from "@/shared";

import { EXACT_NAMES } from "../job-filter.js";
import { DUPLICATE_KEY, isUniqueJobConflict } from "./job-indexes.js";
import { CLAIM_CLEANUP_FIELDS } from "./job-ownership.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";

/** The jobs become due at random times within this many milliseconds, so they do not all run at once. */
const SPREAD_MS = 30_000;

/** Jobs with a unique key are retried in batches of this size. */
const BATCH_SIZE = 1000;

const PRIMARY = { readPreference: "primary" } as const;

export const UNIQUE_KEY_IN_USE = "Cannot retry job: another job holds the same unique key";

interface BulkRetryDependencies {
  readonly collection: Collection;
  readonly emit: EmitEvent;
  readonly notifyPendingJob: NotifyPendingJob;
}

/** One call of `retryJobs()`. */
export class BulkRetry {
  private readonly ctx: BulkRetryDependencies;
  /** The job name of the selector. */
  private readonly name: string | undefined;
  /** Matches the jobs that can be retried. */
  private readonly query: Filter<Document>;
  private readonly now: Date;
  private readonly update: Document[];
  private readonly result: BulkOperationResult = { count: 0, errors: [] };
  constructor(
    ctx: BulkRetryDependencies,
    { name, query, now }: { name: string | undefined; query: Filter<Document>; now: Date },
  ) {
    this.ctx = ctx;
    this.name = name;
    this.query = query;
    this.now = now;
    this.update = [
      {
        $set: {
          status: JobStatus.PENDING,
          failCount: 0,
          nextRunAt: { $add: [now, { $multiply: [{ $rand: {} }, SPREAD_MS] }] },
          updatedAt: now,
        },
      },
      { $unset: ["failReason", ...Object.keys(CLAIM_CLEANUP_FIELDS)] },
    ];
  }
  /** Rejects if a command fails. The jobs that are already pending then still start. */
  async run(): Promise<BulkOperationResult> {
    try {
      const { modifiedCount } = await this.ctx.collection.updateMany(
        { ...this.query, uniqueKey: { $exists: false } },
        this.update,
        EXACT_NAMES,
      );

      this.result.count += modifiedCount;
      await this.retryUniqueJobs();
    } catch (error) {
      if (this.result.count > 0) {
        this.wakeUpForFilter();
        this.report();
      }

      throw error;
    }

    if (this.result.count > 0) {
      this.report();
      await this.wakeUpForEachJob();
    }

    return this.result;
  }
  private report(): void {
    this.ctx.emit("jobs:retried", { count: this.result.count });
  }
  /** `updateMany` stops at the first unique key in use, so each of these jobs gets its own write. */
  private async retryUniqueJobs(): Promise<void> {
    const jobs = this.ctx.collection.find<{ _id: ObjectId }>(
      { ...this.query, uniqueKey: { $exists: true } },
      { projection: { _id: 1 }, ...PRIMARY, ...EXACT_NAMES },
    );

    let ids: ObjectId[] = [];

    for await (const { _id } of jobs) {
      ids.push(_id);

      if (ids.length === BATCH_SIZE) {
        await this.retryBatch(ids);
        ids = [];
      }
    }

    if (ids.length > 0) {
      await this.retryBatch(ids);
    }
  }
  private async retryBatch(ids: readonly ObjectId[]): Promise<void> {
    try {
      const { modifiedCount } = await this.ctx.collection.bulkWrite(
        ids.map((_id) => ({ updateOne: { filter: { ...this.query, _id }, update: this.update } })),
        { ordered: false },
      );

      this.result.count += modifiedCount;
    } catch (error) {
      if (!(error instanceof MongoBulkWriteError)) {
        throw error;
      }

      const { code, result } = error;
      this.result.count += result.modifiedCount;
      const failures = result.getWriteErrors();

      // The code differs if the command itself failed, also when some writes had failed before.
      if (
        code !== DUPLICATE_KEY ||
        result.getWriteConcernError() ||
        !failures.every((failure) => failure.code === DUPLICATE_KEY)
      ) {
        throw error;
      }

      for (const _id of failures.flatMap(({ index }) => ids[index] ?? [])) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- These jobs are few, and one failure ends the retry.
        await this.retryBlockedJob(_id);
      }
    }
  }
  /** A bulk error names no key pattern, so a write of one job tells which unique index rejects it. */
  private async retryBlockedJob(_id: ObjectId): Promise<void> {
    try {
      const { modifiedCount } = await this.ctx.collection.updateOne(
        { ...this.query, _id },
        this.update,
      );

      this.result.count += modifiedCount;
    } catch (error) {
      if (!isUniqueJobConflict(error)) {
        throw error;
      }

      this.result.errors.push({ jobId: _id.toHexString(), error: UNIQUE_KEY_IN_USE });
    }
  }
  private wakeUpForFilter(): void {
    this.ctx.notifyPendingJob(this.name, this.now);
  }
  /** The jobs are already retried, so a failed read is reported as an event. */
  private async wakeUpForEachJob(): Promise<void> {
    const jobs = this.ctx.collection.find<{ name?: unknown; nextRunAt?: unknown }>(
      { ...this.query, status: JobStatus.PENDING, updatedAt: this.now },
      { projection: { name: 1, nextRunAt: 1 }, ...PRIMARY },
    );

    let found = false;

    try {
      for await (const { name, nextRunAt } of jobs) {
        found = true;
        this.ctx.notifyPendingJob(
          isNonEmptyName(name) ? name : undefined,
          nextRunAt instanceof Date ? nextRunAt : this.now,
        );
      }
    } catch (error) {
      found = false;
      reportError(this.ctx.emit, error);
    }

    if (!found) {
      this.wakeUpForFilter();
    }
  }
}
