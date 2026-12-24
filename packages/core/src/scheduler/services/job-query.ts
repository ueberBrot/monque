import { ObjectId } from "mongodb";
import type { Collection } from "mongodb";

import { documentToPersistedJob, JobStatus } from "@/jobs";
import type {
  JobSelector,
  JobStatusType,
  PersistedJob,
  QueueStats,
  QueueViewSummary,
  QueueViewWorkerSummary,
} from "@/jobs";
import { AggregationTimeoutError, ConnectionError, toError } from "@/shared";

import { parseJobNameFilter } from "../helpers.js";
import type { MonqueClock } from "../types.js";
import { QueryCache } from "./query-cache.js";
import type { ResolvedMonqueOptions } from "./types.js";

export interface JobQueryDependencies {
  readonly collection: Collection;
  readonly options: Pick<ResolvedMonqueOptions, "statsCacheTtlMs">;
  readonly clock: Pick<MonqueClock, "monotonicNow">;
  /** The local workers by job name, or only the one with this name. */
  readonly workerSummaries: (name?: string) => ReadonlyMap<string, QueueViewWorkerSummary>;
}

type StatsByGroup = ReadonlyMap<string, QueueStats>;

type StatsDocument = Record<JobStatusType | "total", number> & {
  readonly _id: string;
  readonly avgMs: number | null;
};

/** Group of the statistics for all jobs. No job can have this name. */
const ALL_JOBS = "";

const EMPTY_STATS: Readonly<QueueStats> = {
  pending: 0,
  processing: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
  total: 0,
};

const hasStatus = (status: JobStatusType) => ({ $eq: ["$status", status] });

const countStatus = (status: JobStatusType) => ({ $sum: { $cond: [hasStatus(status), 1, 0] } });

type MongoErrorWithTimeoutCode = Error & {
  code?: unknown;
  writeConcernError?: {
    code?: unknown;
  };
};

const MONGO_MAX_TIME_MS_EXPIRED_CODE = 50;

const isMongoMaxTimeMSExpiredError = (error: Error): boolean => {
  // SAFETY: Optional timeout metadata is inspected without trusting any field value.
  const mongoError = error as MongoErrorWithTimeoutCode;

  return (
    mongoError.code === MONGO_MAX_TIME_MS_EXPIRED_CODE ||
    mongoError.writeConcernError?.code === MONGO_MAX_TIME_MS_EXPIRED_CODE
  );
};

/** Reads single jobs, statistics and Queue Views. */
export class JobQueryService {
  private readonly queueStats: QueryCache<StatsByGroup>;
  private readonly queueViews: QueryCache<StatsByGroup>;
  private readonly ctx: JobQueryDependencies;
  constructor(ctx: JobQueryDependencies) {
    this.queueStats = new QueryCache(ctx.clock, ctx.options.statsCacheTtlMs);
    this.queueViews = new QueryCache(ctx.clock, ctx.options.statsCacheTtlMs);
    this.ctx = ctx;
  }
  async getJob<T = unknown>(id: ObjectId | string): Promise<PersistedJob<T> | null> {
    if (!ObjectId.isValid(id)) {
      return null;
    }

    try {
      const doc = await this.ctx.collection.findOne({ _id: new ObjectId(id) });

      return doc ? documentToPersistedJob<T>(doc) : null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error during getJob";

      throw new ConnectionError(
        `Failed to get job: ${message}`,
        error instanceof Error ? { cause: error } : undefined,
      );
    }
  }
  /** Also keeps reads that still run from filling the cache. */
  clearStatsCache(): void {
    this.queueStats.clear();
    this.queueViews.clear();
  }
  async getQueueStats(filter: Pick<JobSelector, "name"> = {}): Promise<QueueStats> {
    const name = parseJobNameFilter(filter);

    const stats = await this.queueStats.get(
      name ?? ALL_JOBS,
      async () => await this.loadStats("queue stats", ALL_JOBS, name),
    );

    return { ...(stats.get(ALL_JOBS) ?? EMPTY_STATS) };
  }
  /** One summary for each name that has stored jobs or a local worker, sorted by name. */
  async getQueueViewSummaries(
    filter: Pick<JobSelector, "name"> = {},
  ): Promise<readonly QueueViewSummary[]> {
    const nameFilter = parseJobNameFilter(filter);

    const stats = await this.queueViews.get(
      nameFilter ?? ALL_JOBS,
      async () => await this.loadStats("queue view summaries", "$name", nameFilter),
    );

    const workers = this.ctx.workerSummaries(nameFilter);

    const summaries = [...new Set([...stats.keys(), ...workers.keys()])]
      .toSorted((a, b) => a.localeCompare(b))
      .map((name): QueueViewSummary => {
        const worker = workers.get(name);

        return Object.freeze({
          name,
          hasPersistedJobs: stats.has(name),
          hasRegisteredWorker: worker !== undefined,
          stats: Object.freeze({ ...(stats.get(name) ?? EMPTY_STATS) }),
          worker: worker ? Object.freeze(worker) : null,
        });
      });

    return Object.freeze(summaries);
  }
  private async loadStats(
    subject: string,
    group: "$name" | typeof ALL_JOBS,
    name: string | undefined,
  ): Promise<StatsByGroup> {
    try {
      const results = await this.ctx.collection
        .aggregate<StatsDocument>(
          [
            ...(name === undefined ? [] : [{ $match: { name } }]),
            {
              $group: {
                _id: group,
                pending: countStatus(JobStatus.PENDING),
                processing: countStatus(JobStatus.PROCESSING),
                completed: countStatus(JobStatus.COMPLETED),
                failed: countStatus(JobStatus.FAILED),
                cancelled: countStatus(JobStatus.CANCELLED),
                total: { $sum: 1 },
                // The time in the queue counts too, because a completed job has no `lockedAt`.
                avgMs: {
                  $avg: {
                    $cond: [
                      hasStatus(JobStatus.COMPLETED),
                      { $subtract: ["$updatedAt", "$createdAt"] },
                      null,
                    ],
                  },
                },
              },
            },
          ],
          { maxTimeMS: 30_000 },
        )
        .toArray();

      return new Map(
        results.map(({ _id, avgMs, ...counts }) => [
          _id,
          // MongoDB can store dates that are NaN in JavaScript.
          avgMs === null || Number.isNaN(avgMs)
            ? counts
            : { ...counts, avgProcessingDurationMs: Math.round(avgMs) },
        ]),
      );
    } catch (error) {
      const cause = toError(error);

      throw isMongoMaxTimeMSExpiredError(cause)
        ? new AggregationTimeoutError(undefined, { cause })
        : new ConnectionError(`Failed to get ${subject}: ${cause.message}`, { cause });
    }
  }
}
