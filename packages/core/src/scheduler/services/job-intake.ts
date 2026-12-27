import { ObjectId } from "mongodb";
import type {
  BulkWriteResult,
  ClientSession,
  Collection,
  Document,
  MongoBulkWriteError,
  WithId,
} from "mongodb";

import { documentToJob, isRecurringJob, JobStatus } from "@/jobs";
import type {
  EnqueueJob,
  EnqueueManyResult,
  EnqueueOptions,
  Job,
  JobWriteOptions,
  ScheduleOptions,
} from "@/jobs";
import {
  getNextCronDate,
  InvalidJobIdentifierError,
  JobStateError,
  PayloadTooLargeError,
  toConnectionError,
  toError,
  validateJobName,
  validateJobPriority,
  validateJobRunAt,
  validateUniqueKey,
  isDriverError,
} from "@/shared";

import { toDefinition } from "../define-job.js";
import type { ResolvedMonqueOptions } from "../options.js";
import { boundPayloadSize, measurePayload } from "../payload-size.js";
import type { MonqueClock } from "../types.js";
import type { EnsureReady } from "./initialization.js";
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
  readonly ensureReady: EnsureReady;
}

const newJob = <T>(
  name: string,
  data: T,
  { priority = 0, uniqueKey }: EnqueueOptions,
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

interface Schedule {
  readonly data: unknown;
  readonly repeatInterval: string;
  readonly timezone: string | undefined;
  readonly priority: number | undefined;
  readonly nextRunAt: Date;
  readonly now: Date;
}

/**
 * Write a schedule to a new or an existing recurring job, and leave a job that runs once as it is. An
 * existing job gets the new date only if it waits for its next run. A run that started or is due, or
 * the retry of a failed run, comes first.
 */
const recurringUpdate = ({
  data,
  repeatInterval,
  timezone,
  priority,
  nextRunAt,
  now,
}: Schedule): Document[] => {
  const isNew = { $eq: [{ $type: "$status" }, "missing"] };

  const runsOnce = {
    $and: [{ $not: [isNew] }, { $eq: [{ $strLenBytes: { $ifNull: ["$repeatInterval", ""] } }, 0] }],
  };

  const hasOtherDates = {
    $or: [
      { $ne: ["$repeatInterval", repeatInterval] },
      { $ne: [{ $ifNull: ["$timezone", null] }, timezone ?? null] },
    ],
  };

  const waits = {
    $and: [
      { $eq: ["$status", JobStatus.PENDING] },
      { $eq: ["$failCount", 0] },
      { $gt: ["$nextRunAt", now] },
    ],
  };

  const definition = {
    repeatInterval,
    // With `ignoreUndefined`, the driver removes an undefined value and leaves an empty expression.
    data: { $literal: data ?? null },
    timezone: timezone ?? "$$REMOVE",
    priority: priority ?? { $ifNull: ["$priority", 0] },
  };

  const isChanged = {
    $or: Object.entries(definition).map(([field, value]) => ({ $ne: [`$${field}`, value] })),
  };

  const fields = {
    ...definition,
    nextRunAt: {
      $cond: [{ $or: [isNew, { $and: [hasOtherDates, waits] }] }, nextRunAt, "$nextRunAt"],
    },
    status: { $ifNull: ["$status", JobStatus.PENDING] },
    failCount: { $ifNull: ["$failCount", 0] },
    createdAt: { $ifNull: ["$createdAt", now] },
    // After a lost response, a worker finds its stored result by this date.
    updatedAt: { $cond: [isChanged, now, "$updatedAt"] },
  };

  const changes = Object.entries(fields).map(([field, value]): [string, Document] => [
    field,
    { $cond: [runsOnce, `$${field}`, value] },
  ]);

  return [{ $set: Object.fromEntries(changes) }];
};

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
  async enqueue<T>(name: string, data: T, options: EnqueueOptions = {}): Promise<Job<T>> {
    return await this.ctx.observe("intake.enqueue", async () => {
      const job = this.createJob(name, data, options);
      const { session } = options;

      return await this.persist(
        "enqueue",
        async () =>
          job.uniqueKey === undefined
            ? await this.insert(job, session)
            : await this.insertUnique(job, job.uniqueKey, session),
        session,
      );
    });
  }
  async schedule<T>(
    name: string,
    data: T,
    { cron, uniqueKey, timezone, priority, session }: ScheduleOptions,
  ): Promise<Job<T>> {
    return await this.ctx.observe("intake.schedule", async () => {
      this.validate(name, data, { priority });

      // oxlint-disable-next-line typescript/no-unnecessary-condition -- Callers without types can omit the options of 1.x.
      if (uniqueKey === undefined) {
        throw new InvalidJobIdentifierError(
          "uniqueKey",
          "undefined",
          "A recurring job needs a unique key, so that every start of the application finds it again.",
        );
      }

      validateUniqueKey(uniqueKey);

      const planAt = (now: Date): Schedule => ({
        data,
        priority,
        timezone,
        now,
        nextRunAt: getNextCronDate(cron, now, timezone),
        repeatInterval: cron.trim(),
      });

      // Reject an invalid expression now. The date must come later, because the scheduler can still
      // have to create its indexes.
      planAt(this.currentDate());

      return await this.persist(
        "schedule",
        async () =>
          await this.upsertRecurring<T>({ name, uniqueKey }, planAt(this.currentDate()), session),
        session,
      );
    });
  }
  async enqueueMany(
    inputs: readonly EnqueueJob[],
    options: JobWriteOptions = {},
  ): Promise<EnqueueManyResult> {
    return await this.ctx.observe("intake.batch", async () => {
      const jobs = inputs.map((input) =>
        this.createJob(toDefinition(input.job).name, input.data, input),
      );

      return jobs.length === 0
        ? { insertedCount: 0, deduplicatedCount: 0 }
        : await this.persistMany(jobs, options.session);
    });
  }
  private createJob<T>(name: string, data: T, options: EnqueueOptions): NewJob<T> {
    const { runAt } = options;
    this.validate(name, data, options);

    if (runAt !== undefined) {
      validateJobRunAt(runAt);
    }

    const now = this.currentDate();

    return {
      ...newJob(name, data, options, now),
      nextRunAt: runAt === undefined ? now : new Date(runAt),
    };
  }
  private validate(
    name: string,
    data: Job["data"],
    options: Pick<ScheduleOptions, "priority"> & { readonly uniqueKey?: string },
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
    store: () => Promise<Job<T>>,
    session: ClientSession | undefined,
  ): Promise<Job<T>> {
    await this.ctx.ensureReady(session);

    try {
      const persisted = await store();

      if (persisted.status === JobStatus.PENDING) {
        this.notify([persisted], session);
      }

      return persisted;
    } catch (error) {
      // A transaction needs the driver's own error to decide about a retry.
      if (error instanceof JobStateError || session?.inTransaction() === true) {
        throw error;
      }

      throw toConnectionError(`${operation} job`, error);
    }
  }
  private async insert<T>(job: NewJob<T>, session: ClientSession | undefined): Promise<Job<T>> {
    const { insertedId } = await this.ctx.collection.insertOne(
      job,
      session ? { session } : undefined,
    );

    return { ...job, _id: insertedId };
  }
  /** Store the job, or return the one that already holds the unique key. */
  private async insertUnique<T>(
    job: NewJob<T>,
    uniqueKey: string,
    session: ClientSession | undefined,
  ): Promise<Job<T>> {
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

      result = await this.ctx.collection.findOne(filter, {
        readPreference: "primary",
        ...(session && { session }),
      });

      if (!result) {
        throw error;
      }
    }

    if (!result) {
      throw new Error("findOneAndUpdate returned no document");
    }

    return documentToJob<T>(result);
  }
  /** Add the recurring job of a key, or change the one that exists. */
  private async upsertRecurring<T>(
    key: JobKey,
    schedule: Schedule,
    session: ClientSession | undefined,
  ): Promise<Job<T>> {
    const upsert = async () =>
      await this.ctx.collection.findOneAndUpdate(
        { ...key, status: ACTIVE_STATUSES },
        recurringUpdate(schedule),
        { upsert: true, returnDocument: "after", ...(session && { session }) },
      );

    let result: WithId<Document> | null;

    try {
      result = await upsert();
    } catch (error) {
      if (session?.inTransaction() === true || !isUniqueJobConflict(error)) {
        throw error;
      }

      // Two upserts can both find no job. The second one then finds the job of the other.
      result = await upsert();
    }

    if (!result) {
      throw new Error("findOneAndUpdate returned no document");
    }

    const job = documentToJob<T>(result);

    if (!isRecurringJob(job)) {
      throw new JobStateError(
        `Cannot schedule job: a job that runs once has the unique key "${key.uniqueKey}"`,
        job._id.toHexString(),
        job.status,
        "schedule",
      );
    }

    return job;
  }
  private async persistMany(
    jobs: NewJob[],
    session: ClientSession | undefined,
  ): Promise<EnqueueManyResult> {
    await this.ctx.ensureReady(session);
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
