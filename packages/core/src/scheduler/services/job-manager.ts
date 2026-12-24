import { MongoBulkWriteError, ObjectId } from "mongodb";
import type { Collection, Document, Filter, WithId } from "mongodb";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import type { BulkOperationResult, JobSelector, JobStatusType, PersistedJob } from "@/jobs";
import {
  ConnectionError,
  InvalidJobPriorityError,
  JobStateError,
  MonqueError,
  toError,
} from "@/shared";
import { definedProperty } from "@/shared/utils/defined-property.js";
import { validateJobPriority } from "@/shared/utils/job-priority.js";
import { validateJobRunAt } from "@/shared/utils/job-run-at.js";

import { buildSelectorQuery, isNonEmptyName } from "../helpers.js";
import type { MonqueClock } from "../types.js";
import { CLAIM_CLEANUP_FIELDS } from "./job-ownership.js";
import { RETRYABLE_JOB_STATUSES } from "./types.js";
import type { EmitEvent } from "./types.js";
import { DUPLICATE_KEY, isUniqueJobConflict } from "./unique-job-index.js";

/** The longest delay that `retryJobs` adds to spread the retried jobs. */
const RETRY_SPREAD_MS = 30_000;

/** Jobs with a unique key are retried in batches of this size. */
const RETRY_BATCH_SIZE = 1000;

const UNIQUE_KEY_IN_USE = "Cannot retry job: another job holds the same unique key";

type PendingNotificationDocument = Document & {
  name?: unknown;
  nextRunAt?: unknown;
};

type PendingJobEdit =
  | {
      action: "reschedule";
      runAt: Date;
    }
  | {
      action: "setJobPriority";
      priority: number;
    };

export interface JobManagerDependencies {
  readonly collection: Collection;
  readonly clock: Pick<MonqueClock, "now">;
  readonly emit: EmitEvent;
  readonly notifyPendingJob: (name: string | undefined, nextRunAt: Date) => void;
  readonly clearStatsCache: () => void;
}

/** The jobs that match a filter and have one of the allowed statuses, or null if none can. */
const restrictStatus = (
  filter: JobSelector,
  allowed: readonly JobStatusType[],
): Filter<Document> | null => {
  const query = buildSelectorQuery(filter);
  const requested = filter.status === undefined ? allowed : [filter.status].flat();
  const statuses = allowed.filter((status) => requested.includes(status));

  if (statuses.length === 0) {
    return null;
  }

  query["status"] = statuses.length === 1 ? statuses[0] : { $in: statuses };

  return query;
};

/** Changes jobs that no worker holds, one at a time or by filter. */
export class JobManager {
  private readonly ctx: JobManagerDependencies;
  constructor(ctx: JobManagerDependencies) {
    this.ctx = ctx;
  }
  async cancelJob(jobId: string): Promise<PersistedJob | null> {
    return await this.mutate("cancelJob", "cancel job", async () => {
      if (!ObjectId.isValid(jobId)) {
        return null;
      }

      const _id = new ObjectId(jobId);

      const result = await this.ctx.collection.findOneAndUpdate(
        { _id, status: JobStatus.PENDING },
        { $set: { status: JobStatus.CANCELLED, updatedAt: this.now() } },
        { returnDocument: "after" },
      );

      if (result) {
        const job = documentToPersistedJob(result);
        this.ctx.emit("job:cancelled", { job });

        return job;
      }

      const current = await this.findCurrent(_id);

      if (!current) {
        return null;
      }

      if (current.status === JobStatus.CANCELLED) {
        return documentToPersistedJob(current);
      }

      throw new JobStateError(
        `Cannot cancel job in status '${current.status}'`,
        jobId,
        current.status,
        "cancel",
      );
    });
  }
  async retryJob(jobId: string): Promise<PersistedJob | null> {
    return await this.mutate("retryJob", "retry job", async () => {
      if (!ObjectId.isValid(jobId)) {
        return null;
      }

      const _id = new ObjectId(jobId);
      const now = this.now();

      const update = {
        $set: {
          status: JobStatus.PENDING,
          failCount: 0,
          nextRunAt: now,
          updatedAt: now,
        },
        $unset: { failReason: "", ...CLAIM_CLEANUP_FIELDS },
      };

      let result: WithId<Document> | null = null;
      let uniqueKeyInUse = false;

      try {
        result = await this.ctx.collection.findOneAndUpdate(
          { _id, status: { $in: RETRYABLE_JOB_STATUSES } },
          update,
          { returnDocument: "before" },
        );
      } catch (error) {
        uniqueKeyInUse = isUniqueJobConflict(error);

        if (!uniqueKeyInUse) {
          throw error;
        }
      }

      if (!result) {
        const current = await this.findCurrent(_id);

        if (!current) {
          return null;
        }

        throw new JobStateError(
          uniqueKeyInUse ? UNIQUE_KEY_IN_USE : `Cannot retry job in status '${current.status}'`,
          jobId,
          current.status,
          "retry",
        );
      }

      const removed = Object.fromEntries(
        Object.keys(update.$unset).map((field) => [field, undefined]),
      );

      const job = documentToPersistedJob({ ...result, ...removed, ...update.$set });

      const previousStatus =
        result["status"] === JobStatus.CANCELLED ? JobStatus.CANCELLED : JobStatus.FAILED;

      this.ctx.notifyPendingJob(job.name, job.nextRunAt);
      this.ctx.emit("job:retried", { job, previousStatus });

      return job;
    });
  }
  async rescheduleJob(jobId: string, runAt: Date): Promise<PersistedJob | null> {
    return await this.mutate(
      "rescheduleJob",
      "reschedule job",
      async () => await this.editPendingJob(jobId, { action: "reschedule", runAt }),
    );
  }
  async setJobPriority(jobId: string, priority: number): Promise<PersistedJob | null> {
    return await this.mutate("setJobPriority", "change job priority", async () => {
      if (priority === undefined) {
        throw new InvalidJobPriorityError();
      }

      validateJobPriority(priority);

      return await this.editPendingJob(jobId, { action: "setJobPriority", priority });
    });
  }
  async deleteJob(jobId: string): Promise<boolean> {
    return await this.mutate("deleteJob", "delete job", async () => {
      if (!ObjectId.isValid(jobId)) {
        return false;
      }

      const result = await this.ctx.collection.deleteOne({ _id: new ObjectId(jobId) });

      if (result.deletedCount === 0) {
        return false;
      }

      this.ctx.emit("job:deleted", { jobId });

      return true;
    });
  }
  async cancelJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const query = restrictStatus(filter, [JobStatus.PENDING]);

    return await this.mutate("cancelJobs", "cancel jobs", async () => {
      if (!query) {
        return { count: 0, errors: [] };
      }

      const { modifiedCount: count } = await this.ctx.collection.updateMany(query, {
        $set: { status: JobStatus.CANCELLED, updatedAt: this.now() },
      });

      if (count > 0) {
        this.ctx.emit("jobs:cancelled", { count });
      }

      return { count, errors: [] };
    });
  }
  async retryJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const query = restrictStatus(filter, RETRYABLE_JOB_STATUSES);

    return await this.mutate("retryJobs", "retry jobs", async () => {
      const retried: BulkOperationResult = { count: 0, errors: [] };

      if (!query) {
        return retried;
      }

      const now = this.now();

      const update = [
        {
          $set: {
            status: JobStatus.PENDING,
            failCount: 0,
            nextRunAt: { $add: [now, { $multiply: [{ $rand: {} }, RETRY_SPREAD_MS] }] },
            updatedAt: now,
          },
        },
        {
          $unset: ["failReason", ...Object.keys(CLAIM_CLEANUP_FIELDS)],
        },
      ];

      try {
        const { modifiedCount } = await this.ctx.collection.updateMany(
          { ...query, uniqueKey: { $exists: false } },
          update,
        );

        retried.count += modifiedCount;
        await this.retryUniqueJobs(query, update, retried);
      } catch (error) {
        if (retried.count > 0) {
          this.ctx.notifyPendingJob(filter.name, now);
          this.ctx.emit("jobs:retried", { count: retried.count });
        }

        throw error;
      }

      if (retried.count > 0) {
        this.ctx.emit("jobs:retried", { count: retried.count });
        await this.notifyRetriedJobs(filter, now);
      }

      return retried;
    });
  }
  async deleteJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const query = buildSelectorQuery(filter);

    return await this.mutate("deleteJobs", "delete jobs", async () => {
      const { deletedCount: count } = await this.ctx.collection.deleteMany(query);

      if (count > 0) {
        this.ctx.emit("jobs:deleted", { count });
      }

      return { count, errors: [] };
    });
  }
  private now(): Date {
    return new Date(this.ctx.clock.now());
  }
  /** A write can succeed before a listener throws, so cached statistics expire in both cases. */
  private async mutate<T>(operation: string, action: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof MonqueError) {
        throw error;
      }

      const message = error instanceof Error ? error.message : `Unknown error during ${operation}`;

      throw new ConnectionError(
        `Failed to ${action}: ${message}`,
        error instanceof Error ? { cause: error } : undefined,
      );
    } finally {
      this.ctx.clearStatsCache();
    }
  }
  private async findCurrent(_id: ObjectId) {
    return await this.ctx.collection.findOne<WithId<{ status: string }>>(
      { _id },
      { readPreference: "primary" },
    );
  }
  private async editPendingJob(jobId: string, edit: PendingJobEdit): Promise<PersistedJob | null> {
    if (!ObjectId.isValid(jobId)) {
      return null;
    }

    if (edit.action === "reschedule") {
      validateJobRunAt(edit.runAt);
    }

    const _id = new ObjectId(jobId);

    const fields =
      edit.action === "reschedule" ? { nextRunAt: edit.runAt } : { priority: edit.priority };

    const result = await this.ctx.collection.findOneAndUpdate(
      { _id, status: JobStatus.PENDING },
      { $set: { ...fields, updatedAt: this.now() } },
      { returnDocument: "after" },
    );

    if (result) {
      const job = documentToPersistedJob(result);
      this.ctx.notifyPendingJob(job.name, job.nextRunAt);

      return job;
    }

    const current = await this.findCurrent(_id);

    if (!current) {
      return null;
    }

    const action = edit.action === "reschedule" ? "reschedule" : "change priority of";

    throw new JobStateError(
      `Cannot ${action} job in status '${current.status}'`,
      jobId,
      current.status,
      edit.action,
    );
  }
  /**
   * `updateMany` stops at the first unique key in use, so each of these jobs gets its own write.
   * `retried` also counts the jobs of a call that fails.
   */
  private async retryUniqueJobs(
    query: Filter<Document>,
    update: Document[],
    retried: BulkOperationResult,
  ): Promise<void> {
    for await (const _id of this.retryInBatches(query, update, retried)) {
      await this.retryBlockedJob({ ...query, _id }, update, retried);
    }
  }
  /** @yields {ObjectId} The jobs that a unique index rejects. */
  private async *retryInBatches(
    query: Filter<Document>,
    update: Document[],
    retried: BulkOperationResult,
  ): AsyncGenerator<ObjectId> {
    const { collection } = this.ctx;
    const findUniqueJobs = collection.find.bind(collection);

    const cursor = findUniqueJobs<{ _id: ObjectId }>(
      { ...query, uniqueKey: { $exists: true } },
      { projection: { _id: 1 }, readPreference: "primary" },
    );

    let ids: ObjectId[] = [];

    for await (const { _id } of cursor) {
      ids.push(_id);

      if (ids.length === RETRY_BATCH_SIZE) {
        yield* await this.retryBatch(ids, query, update, retried);
        ids = [];
      }
    }

    if (ids.length > 0) {
      yield* await this.retryBatch(ids, query, update, retried);
    }
  }
  private async retryBatch(
    ids: readonly ObjectId[],
    query: Filter<Document>,
    update: Document[],
    retried: BulkOperationResult,
  ): Promise<ObjectId[]> {
    try {
      const { modifiedCount } = await this.ctx.collection.bulkWrite(
        ids.map((_id) => ({ updateOne: { filter: { ...query, _id }, update } })),
        { ordered: false },
      );

      retried.count += modifiedCount;

      return [];
    } catch (error) {
      if (!(error instanceof MongoBulkWriteError)) {
        throw error;
      }

      const { code, result } = error;
      retried.count += result.modifiedCount;
      const failures = result.getWriteErrors();

      // The code differs if the command itself failed, also when some writes had failed before.
      if (
        code !== DUPLICATE_KEY ||
        result.getWriteConcernError() ||
        !failures.every((failure) => failure.code === DUPLICATE_KEY)
      ) {
        throw error;
      }

      return failures.flatMap(({ index }) => ids[index] ?? []);
    }
  }
  /** A bulk error names no key pattern, so a write of one job tells which unique index rejects it. */
  private async retryBlockedJob(
    query: Filter<Document> & { _id: ObjectId },
    update: Document[],
    retried: BulkOperationResult,
  ): Promise<void> {
    try {
      const { modifiedCount } = await this.ctx.collection.updateOne(query, update);
      retried.count += modifiedCount;
    } catch (error) {
      if (!isUniqueJobConflict(error)) {
        throw error;
      }

      retried.errors.push({ jobId: query._id.toHexString(), error: UNIQUE_KEY_IN_USE });
    }
  }
  /** The jobs are already retried, so a failed read is reported as an event. */
  private async notifyRetriedJobs(filter: JobSelector, updatedAt: Date): Promise<void> {
    try {
      const notified = await this.notifyEachRetriedJob(filter, updatedAt);

      if (!notified) {
        this.ctx.notifyPendingJob(filter.name, updatedAt);
      }
    } catch (error) {
      this.ctx.emit("job:error", { error: toError(error) });
      this.ctx.notifyPendingJob(filter.name, updatedAt);
    }
  }
  private async notifyEachRetriedJob(filter: JobSelector, updatedAt: Date): Promise<boolean> {
    // Retried Jobs are pending; retain only the original name and creation-date scope.
    const query = buildSelectorQuery({
      ...definedProperty(filter, "name"),
      ...definedProperty(filter, "olderThan"),
      ...definedProperty(filter, "newerThan"),
    });

    query["status"] = JobStatus.PENDING;
    query["updatedAt"] = updatedAt;

    const { collection } = this.ctx;
    const findNotificationJobs = collection.find.bind(collection);

    const cursor = findNotificationJobs<PendingNotificationDocument>(query, {
      projection: { name: 1, nextRunAt: 1 },
      readPreference: "primary",
    });

    let notified = false;

    for await (const job of cursor) {
      notified = true;
      const name = isNonEmptyName(job.name) ? job.name : undefined;
      const nextRunAt = job.nextRunAt instanceof Date ? job.nextRunAt : updatedAt;
      this.ctx.notifyPendingJob(name, nextRunAt);
    }

    return notified;
  }
}
