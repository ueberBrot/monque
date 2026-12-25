import { ObjectId } from "mongodb";
import type {
  BulkWriteResult,
  ClientSession,
  Collection,
  Document,
  Filter,
  MongoBulkWriteError,
  WithId,
} from "mongodb";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import type {
  EnqueueDefinedJob,
  EnqueueJob,
  EnqueueManyResult,
  EnqueueOptions,
  Job,
  JobWriteOptions,
  NowOptions,
  PersistedJob,
  ScheduleOptions,
} from "@/jobs";
import {
  ConnectionError,
  getNextCronDate,
  PayloadTooLargeError,
  toConnectionError,
  toError,
  validateJobName,
  validateJobPriority,
  validateJobRunAt,
  validateUniqueKey,
  isDriverError,
} from "@/shared";

import type { ResolvedMonqueOptions } from "../options.js";
import { boundPayloadSize, measurePayload } from "../payload-size.js";
import type { MonqueClock } from "../types.js";
import { isUniqueJobBulkConflict, isUniqueJobConflict } from "./job-indexes.js";
import type { ObserveOperation } from "./operation-telemetry.js";
import type { NotifyPendingJob } from "./pending-notification-router.js";

type NewJob<T = unknown> = Omit<Job<T>, "_id">;

interface JobKey {
  readonly name: string;
  readonly uniqueKey: string;
}

/** The jobs that hold their unique key. */
const ACTIVE_STATUSES = { $in: [JobStatus.PENDING, JobStatus.PROCESSING] };

export interface JobIntakeDependencies {
  readonly collection: Collection;
  readonly options: Pick<ResolvedMonqueOptions, "maxPayloadSize">;
  readonly clock: Pick<MonqueClock, "now">;
  readonly notifyPendingJob: NotifyPendingJob;
  readonly observe: ObserveOperation;
}

const newJob = <T>(
  name: string,
  data: T,
  { priority = 0, uniqueKey }: Pick<EnqueueOptions, "priority" | "uniqueKey">,
  now: Date,
): Omit<NewJob<T>, "nextRunAt"> => ({
  name,
  data,
  priority,
  status: JobStatus.PENDING,
  failCount: 0,
  createdAt: now,
  updatedAt: now,
  ...(uniqueKey !== undefined && { uniqueKey }),
});

/** The unique keys of failed writes, or null if anything else went wrong too. */
const findConflicts = ({ result }: MongoBulkWriteError, jobs: NewJob[]): JobKey[] | null => {
  const conflicts = result.getWriteErrors().flatMap((writeError) => {
    const { name, uniqueKey } = jobs[writeError.index] ?? {};

    return name !== undefined && uniqueKey !== undefined && isUniqueJobBulkConflict(writeError)
      ? [{ name, uniqueKey }]
      : [];
  });

  const accountedFor = result.upsertedCount + result.matchedCount + conflicts.length;

  return accountedFor === jobs.length && !result.getWriteConcernError() ? conflicts : null;
};

/** Validates and stores new jobs. */
export class JobIntake {
  private readonly ctx: JobIntakeDependencies;
  constructor(ctx: JobIntakeDependencies) {
    this.ctx = ctx;
  }
  async enqueue<T>(name: string, data: T, options: EnqueueOptions = {}): Promise<PersistedJob<T>> {
    return await this.ctx.observe("intake.enqueue", async () => {
      const job = this.createJob(name, data, options);

      return await this.persist("enqueue", job, options.session);
    });
  }
  async now<T>(name: string, data: T, options: NowOptions = {}): Promise<PersistedJob<T>> {
    return await this.enqueue(name, data, { ...options, runAt: this.currentDate() });
  }
  async schedule<T>(
    cron: string,
    name: string,
    data: T,
    options: ScheduleOptions = {},
  ): Promise<PersistedJob<T>> {
    return await this.ctx.observe("intake.schedule", async () => {
      this.validate(name, data, options);
      const now = this.currentDate();

      const job: NewJob<T> = {
        ...newJob(name, data, options, now),
        nextRunAt: getNextCronDate(cron, now, options.timezone),
        repeatInterval: cron.trim(),
      };

      if (options.timezone !== undefined) {
        job.timezone = options.timezone;
      }

      return await this.persist("schedule", job, options.session);
    });
  }
  async enqueueMany(
    inputs: readonly (EnqueueJob | EnqueueDefinedJob)[],
    options: JobWriteOptions = {},
  ): Promise<EnqueueManyResult> {
    return await this.ctx.observe("intake.batch", async () => {
      const jobs = inputs.map((input) =>
        this.createJob(input.name ?? input.job.name, input.data, input),
      );

      return jobs.length === 0
        ? { insertedCount: 0, deduplicatedCount: 0 }
        : await this.persistMany(jobs, options.session);
    });
  }
  private createJob<T>(name: string, data: T, options: EnqueueOptions): NewJob<T> {
    this.validate(name, data, options);

    if (options.runAt !== undefined) {
      validateJobRunAt(options.runAt);
    }

    const now = this.currentDate();

    return { ...newJob(name, data, options, now), nextRunAt: options.runAt ?? now };
  }
  private validate(
    name: string,
    data: Job["data"],
    options: Pick<EnqueueOptions, "priority" | "uniqueKey">,
  ): void {
    validateJobName(name);

    if (options.uniqueKey !== undefined) {
      validateUniqueKey(options.uniqueKey);
    }

    this.validatePayloadSize(data);
    validateJobPriority(options.priority);
  }
  private validatePayloadSize(data: Job["data"]): void {
    const { maxPayloadSize } = this.ctx.options;
    let size: number;

    try {
      if (boundPayloadSize(data) < maxPayloadSize) {
        return;
      }

      size = measurePayload(data, this.ctx.collection.bsonOptions);
    } catch (error) {
      const cause = toError(error);

      const sizeError = new PayloadTooLargeError(
        `Failed to calculate job payload size: ${cause.message}`,
        -1,
        maxPayloadSize,
      );

      sizeError.cause = cause;
      throw sizeError;
    }

    if (size > maxPayloadSize) {
      throw new PayloadTooLargeError(
        `Job payload exceeds maximum size: ${size} bytes > ${maxPayloadSize} bytes`,
        size,
        maxPayloadSize,
      );
    }
  }
  private async persist<T>(
    operation: "enqueue" | "schedule",
    job: NewJob<T>,
    session: ClientSession | undefined,
  ): Promise<PersistedJob<T>> {
    try {
      const persisted =
        job.uniqueKey === undefined
          ? await this.insert(job, session)
          : await this.insertUnique(operation, job, job.uniqueKey, session);

      if (persisted.status === JobStatus.PENDING) {
        this.notify([persisted], session);
      }

      return persisted;
    } catch (error) {
      // A transaction needs the driver's own error to decide about a retry.
      if (session?.inTransaction() === true || error instanceof ConnectionError) {
        throw error;
      }

      throw toConnectionError(`${operation} job`, error);
    }
  }
  private async insert<T>(
    job: NewJob<T>,
    session: ClientSession | undefined,
  ): Promise<PersistedJob<T>> {
    const { insertedId } = await this.ctx.collection.insertOne(
      job,
      session ? { session } : undefined,
    );

    return { ...job, _id: insertedId };
  }
  /** Store the job, or return the one that already holds the unique key. */
  private async insertUnique<T>(
    operation: "enqueue" | "schedule",
    job: NewJob<T>,
    uniqueKey: string,
    session: ClientSession | undefined,
  ): Promise<PersistedJob<T>> {
    const filter = { uniqueKey, name: job.name, status: ACTIVE_STATUSES };
    let result: WithId<Document> | null;

    try {
      result = await this.ctx.collection.findOneAndUpdate(
        filter,
        { $setOnInsert: job },
        { upsert: true, returnDocument: "after", ...(session && { session }) },
      );
    } catch (error) {
      // Two upserts can both find no job. The unique index then rejects the later insert.
      if (session?.inTransaction() === true || !isUniqueJobConflict(error)) {
        throw error;
      }

      result = await this.findCompetingJob(filter, session);

      if (!result) {
        throw error;
      }
    }

    if (!result) {
      throw new ConnectionError(
        `Failed to ${operation} job: findOneAndUpdate returned no document`,
      );
    }

    return documentToPersistedJob<T>(result);
  }
  private async findCompetingJob(
    filter: Filter<Document>,
    session: ClientSession | undefined,
  ): Promise<WithId<Document> | null> {
    return await this.ctx.collection.findOne(filter, {
      readPreference: "primary",
      ...(session && { session }),
    });
  }
  private async persistMany(
    jobs: NewJob[],
    session: ClientSession | undefined,
  ): Promise<EnqueueManyResult> {
    let result: BulkWriteResult | undefined;

    try {
      result = await this.ctx.collection.bulkWrite(
        jobs.map((job) => ({
          updateOne: {
            filter:
              job.uniqueKey === undefined
                ? { _id: new ObjectId() }
                : { name: job.name, uniqueKey: job.uniqueKey, status: ACTIVE_STATUSES },
            update: { $setOnInsert: job },
            upsert: true,
          },
        })),
        { ordered: false, ...(session && { session }) },
      );

      return { insertedCount: result.upsertedCount, deduplicatedCount: result.matchedCount };
    } catch (error) {
      if (session?.inTransaction() === true) {
        throw error;
      }

      if (isDriverError(error, "MongoBulkWriteError")) {
        ({ result } = error);
        const reconciled = await this.reconcileConflicts(error, jobs, session);

        if (reconciled) {
          return reconciled;
        }
      }

      throw toConnectionError("enqueue jobs", error);
    } finally {
      // A batch that fails can still store some of its jobs.
      const inserted = Object.keys(result?.upsertedIds ?? {});
      this.notify(
        inserted.flatMap((index) => jobs[Number(index)] ?? []),
        session,
      );
    }
  }
  /** Count jobs as duplicates if each failed write lost a race for its unique key. */
  private async reconcileConflicts(
    error: MongoBulkWriteError,
    jobs: NewJob[],
    session: ClientSession | undefined,
  ): Promise<EnqueueManyResult | null> {
    const conflicts = findConflicts(error, jobs);

    if (!conflicts || !(await this.areActive(conflicts, session))) {
      return null;
    }

    const { upsertedCount, matchedCount } = error.result;

    return { insertedCount: upsertedCount, deduplicatedCount: matchedCount + conflicts.length };
  }
  /** Tell whether each key has an active job. A failed read counts as no. */
  private async areActive(keys: JobKey[], session: ClientSession | undefined): Promise<boolean> {
    try {
      const cursor = this.ctx.collection.find(
        { $or: keys, status: ACTIVE_STATUSES },
        {
          projection: { name: 1, uniqueKey: 1 },
          readPreference: "primary",
          ...(session && { session }),
        },
      );

      const jobs = await cursor.toArray();
      const active = new Set(jobs.map((job) => JSON.stringify([job["name"], job["uniqueKey"]])));

      return keys.every(({ name, uniqueKey }) => active.has(JSON.stringify([name, uniqueKey])));
    } catch {
      return false;
    }
  }
  /** Wake the scheduler for stored jobs. Jobs of an open transaction are not visible yet. */
  private notify(
    jobs: readonly Pick<Job, "name" | "nextRunAt">[],
    session: ClientSession | undefined,
  ): void {
    if (session?.inTransaction() === true) {
      return;
    }

    // The claims after a wakeup find the later jobs of a name.
    for (const [name, sameName] of Map.groupBy(jobs, (job) => job.name)) {
      const [earliest] = sameName.toSorted((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime());
      this.ctx.notifyPendingJob(name, earliest?.nextRunAt);
    }
  }
  private currentDate(): Date {
    return new Date(this.ctx.clock.now());
  }
}
