import { ObjectId } from "mongodb";
import type { Collection, Document, Filter, WithId } from "mongodb";

import type { EmitEvent } from "@/events";
import { documentToPersistedJob, JobStatus } from "@/jobs";
import type {
  BulkOperationResult,
  DeleteJobOptions,
  JobSelector,
  JobStatusType,
  PersistedJob,
  RetryJobOptions,
} from "@/jobs";
import {
  InvalidJobPriorityError,
  JobStateError,
  MonqueError,
  toConnectionError,
  validateJobPriority,
  validateJobRunAt,
} from "@/shared";

import { buildSelectorQuery, EXACT_NAMES } from "../job-filter.js";
import type { MonqueClock } from "../types.js";
import { BulkRetry, UNIQUE_KEY_IN_USE } from "./bulk-retry.js";
import { isUniqueJobConflict } from "./job-indexes.js";
import { CLAIM_CLEANUP_FIELDS } from "./job-ownership.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";

const RETRYABLE_STATUSES = [JobStatus.FAILED, JobStatus.CANCELLED];

type JobAction = JobStateError["attemptedAction"];

const ACTION_TEXTS: Record<JobAction, string> = {
  cancel: "cancel",
  retry: "retry",
  reschedule: "reschedule",
  setJobPriority: "change priority of",
  delete: "delete",
};

/** Explain why the action did not change the job. Returns null if there is no job. */
const refuse = (
  action: JobAction,
  job: WithId<{ status: string }> | null,
  reason = `Cannot ${ACTION_TEXTS[action]} job in status '${job?.status}'`,
): null => {
  if (job) {
    throw new JobStateError(reason, job._id.toHexString(), job.status, action);
  }

  return null;
};

export interface JobManagerDependencies {
  readonly collection: Collection;
  readonly clock: Pick<MonqueClock, "now">;
  readonly emit: EmitEvent;
  readonly notifyPendingJob: NotifyPendingJob;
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

/**
 * Changes and deletes jobs, one at a time or by filter. Only a delete also affects jobs that a worker
 * holds.
 */
export class JobManager {
  private readonly ctx: JobManagerDependencies;
  constructor(ctx: JobManagerDependencies) {
    this.ctx = ctx;
  }
  async cancelJob(jobId: string): Promise<PersistedJob | null> {
    return await this.changeJob("cancel job", jobId, async (_id) => {
      const job = await this.updatePendingJob(_id, { status: JobStatus.CANCELLED });

      if (job) {
        this.ctx.emit("job:cancelled", { job });

        return job;
      }

      const current = await this.findCurrent(_id);

      if (current?.status === JobStatus.CANCELLED) {
        return documentToPersistedJob(current);
      }

      return refuse("cancel", current);
    });
  }
  async retryJob(jobId: string, { status }: RetryJobOptions = {}): Promise<PersistedJob | null> {
    const allowed = RETRYABLE_STATUSES.filter((from) => status === undefined || from === status);

    return await this.changeJob("retry job", jobId, async (_id) => {
      const now = this.now();
      const reset = { status: JobStatus.PENDING, failCount: 0, nextRunAt: now, updatedAt: now };
      const removed = { failReason: "", ...CLAIM_CLEANUP_FIELDS };
      let previous: WithId<Document> | null = null;
      let conflict = false;

      try {
        previous = await this.ctx.collection.findOneAndUpdate(
          { _id, status: { $in: allowed } },
          { $set: reset, $unset: removed },
          { returnDocument: "before" },
        );
      } catch (error) {
        conflict = isUniqueJobConflict(error);

        if (!conflict) {
          throw error;
        }
      }

      if (!previous) {
        return refuse(
          "retry",
          await this.findCurrent(_id),
          conflict ? UNIQUE_KEY_IN_USE : undefined,
        );
      }

      const job = documentToPersistedJob({
        ...previous,
        ...Object.fromEntries(Object.keys(removed).map((field) => [field, undefined])),
        ...reset,
      });

      this.ctx.notifyPendingJob(job.name, job.nextRunAt);
      this.ctx.emit("job:retried", {
        job,
        previousStatus:
          previous["status"] === JobStatus.CANCELLED ? JobStatus.CANCELLED : JobStatus.FAILED,
      });

      return job;
    });
  }
  async rescheduleJob(jobId: string, runAt: Date): Promise<PersistedJob | null> {
    return await this.changeJob("reschedule job", jobId, async (_id) => {
      validateJobRunAt(runAt);

      return await this.editPendingJob("reschedule", _id, { nextRunAt: runAt });
    });
  }
  async setJobPriority(jobId: string, priority: number): Promise<PersistedJob | null> {
    if (priority === undefined) {
      throw new InvalidJobPriorityError();
    }

    validateJobPriority(priority);

    return await this.changeJob(
      "change job priority",
      jobId,
      async (_id) => await this.editPendingJob("setJobPriority", _id, { priority }),
    );
  }
  async deleteJob(jobId: string, { status }: DeleteJobOptions = {}): Promise<boolean> {
    const deleted = await this.changeJob("delete job", jobId, async (_id) => {
      const { deletedCount } = await this.ctx.collection.deleteOne(
        status === undefined ? { _id } : { _id, status },
      );

      if (deletedCount > 0) {
        this.ctx.emit("job:deleted", { jobId });

        return true;
      }

      return status === undefined ? false : refuse("delete", await this.findCurrent(_id));
    });

    return deleted === true;
  }
  async cancelJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const query = restrictStatus(filter, [JobStatus.PENDING]);

    return await this.write("cancel jobs", async () => {
      if (!query) {
        return { count: 0, errors: [] };
      }

      const { modifiedCount: count } = await this.ctx.collection.updateMany(
        query,
        { $set: { status: JobStatus.CANCELLED, updatedAt: this.now() } },
        EXACT_NAMES,
      );

      if (count > 0) {
        this.ctx.emit("jobs:cancelled", { count });
      }

      return { count, errors: [] };
    });
  }
  async retryJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const query = restrictStatus(filter, RETRYABLE_STATUSES);
    const { name } = filter;

    return await this.write("retry jobs", async () =>
      query
        ? await new BulkRetry(this.ctx, { name, query, now: this.now() }).run()
        : { count: 0, errors: [] },
    );
  }
  async deleteJobs(filter: JobSelector): Promise<BulkOperationResult> {
    const query = buildSelectorQuery(filter);

    return await this.write("delete jobs", async () => {
      const { deletedCount: count } = await this.ctx.collection.deleteMany(query, EXACT_NAMES);

      if (count > 0) {
        this.ctx.emit("jobs:deleted", { count });
      }

      return { count, errors: [] };
    });
  }
  private now(): Date {
    return new Date(this.ctx.clock.now());
  }
  /** Returns null for an invalid ID, because no job can have it. */
  private async changeJob<T>(
    action: string,
    jobId: string,
    change: (_id: ObjectId) => Promise<T>,
  ): Promise<T | null> {
    return ObjectId.isValid(jobId)
      ? await this.write(action, async () => await change(new ObjectId(jobId)))
      : null;
  }
  /** A write that fails can have changed jobs, so cached statistics expire in both cases. */
  private async write<T>(action: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      throw error instanceof MonqueError ? error : toConnectionError(action, error);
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
  /** Returns null if no pending job has this ID. */
  private async updatePendingJob(
    _id: ObjectId,
    fields: Partial<Pick<PersistedJob, "status" | "nextRunAt" | "priority">>,
  ): Promise<PersistedJob | null> {
    const document = await this.ctx.collection.findOneAndUpdate(
      { _id, status: JobStatus.PENDING },
      { $set: { ...fields, updatedAt: this.now() } },
      { returnDocument: "after" },
    );

    return document && documentToPersistedJob(document);
  }
  private async editPendingJob(
    action: JobAction,
    _id: ObjectId,
    fields: Partial<Pick<PersistedJob, "nextRunAt" | "priority">>,
  ): Promise<PersistedJob | null> {
    const job = await this.updatePendingJob(_id, fields);

    if (job) {
      this.ctx.notifyPendingJob(job.name, job.nextRunAt);

      return job;
    }

    return refuse(action, await this.findCurrent(_id));
  }
}
