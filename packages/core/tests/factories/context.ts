import { fromPartial } from "@total-typescript/shoehorn";
import type { Collection } from "mongodb";
import { vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import type { PersistedJob } from "@/jobs";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { makeOperationObserver } from "@/scheduler/services/operation-telemetry.js";
import type { ResolvedMonqueOptions } from "@/scheduler/services/types.js";
import { WorkerAdmission } from "@/scheduler/services/worker-admission.js";
import { systemClock, systemRandom } from "@/scheduler/system-clock.js";
import { definedProperty } from "@/shared/utils/defined-property.js";
import type { WorkerRegistration } from "@/workers";
import type { MockFunction } from "@tests/setup/mock-function.js";

const createMockCollection = () => ({
  insertOne: vi.fn<MockFunction<Collection["insertOne"]>>(),
  insertMany: vi.fn<MockFunction<Collection["insertMany"]>>(),
  bulkWrite: vi.fn<MockFunction<Collection["bulkWrite"]>>(),
  findOne: vi.fn<MockFunction<Collection["findOne"]>>(),
  find: vi.fn<MockFunction<Collection["find"]>>(),
  findOneAndUpdate: vi.fn<MockFunction<Collection["findOneAndUpdate"]>>(),
  updateOne: vi.fn<MockFunction<Collection["updateOne"]>>(),
  updateMany: vi.fn<MockFunction<Collection["updateMany"]>>().mockResolvedValue({
    acknowledged: true,
    matchedCount: 0,
    modifiedCount: 0,
    upsertedCount: 0,
    upsertedId: null,
  }),
  deleteOne: vi.fn<MockFunction<Collection["deleteOne"]>>(),
  deleteMany: vi.fn<MockFunction<Collection["deleteMany"]>>(),
  countDocuments: vi.fn<MockFunction<Collection["countDocuments"]>>(),
  options: vi.fn<MockFunction<Collection["options"]>>().mockResolvedValue({}),
  aggregate: vi.fn<MockFunction<Collection["aggregate"]>>(),
  watch: vi.fn<MockFunction<Collection["watch"]>>(),
  createIndexes: vi.fn<MockFunction<Collection["createIndexes"]>>(),
});

const DEFAULT_TEST_OPTIONS: ResolvedMonqueOptions = {
  collectionName: "test_jobs",
  pollInterval: 1000,
  safetyPollInterval: 30_000,
  maxRetries: 3,
  baseRetryInterval: 100,
  shutdownTimeout: 5000,
  workerConcurrency: 5,
  schedulerInstanceId: "test-instance-id",
  leaseDuration: 10_000,
  heartbeatInterval: 1000,
  maxBackoffDelay: undefined,
  jobRetention: undefined,
  instanceConcurrency: undefined,
  skipIndexCreation: false,
  maxPayloadSize: undefined,
  statsCacheTtlMs: 5000,
};

interface FixtureDependencies {
  collection: Collection;
  options: ResolvedMonqueOptions;
  instanceId: string;
  admission: WorkerAdmission;
  isRunning: () => boolean;
  isPaused: (name?: string) => boolean;
  emit: <K extends keyof MonqueEventMap>(event: K, payload: MonqueEventMap[K]) => boolean;
  notifyPendingJob: (name: string | undefined, nextRunAt: Date) => void;
  notifyJobFinished: (name: string) => void;
}

export const createMockContext = (overrides: Partial<FixtureDependencies> = {}) => {
  const mockCollection = createMockCollection();

  const emitHistory: {
    event: string;
    payload: unknown;
  }[] = [];

  const options = overrides.options ?? { ...DEFAULT_TEST_OPTIONS };
  const admission = overrides.admission ?? new WorkerAdmission(options);

  const registerWorker = (name: string, worker: WorkerRegistration) => {
    const { activeJobs } = worker;
    admission.register(name, worker.handler, {
      concurrency: worker.concurrency,
      ...worker.retryOptions,
      ...definedProperty(worker, "schema"),
      replace: true,
    });

    for (const job of activeJobs.values()) {
      admission.beginExecution(name, job);
    }

    // Existing fixture references observe the owner's current execution records.
    Object.defineProperty(worker, "activeJobs", {
      get: () => admission.workers.get(name)?.activeJobs ?? new Map(),
      configurable: true,
    });
  };

  const storage = {
    options,
    collection: fromPartial<Collection>(mockCollection),
    clock: systemClock,
    random: systemRandom,
    observe: makeOperationObserver(undefined, systemClock),
  };

  const ctx = {
    ...storage,
    ownership: new JobOwnership(storage),
    instanceId: "test-instance-id",
    clearStatsCache: vi.fn<() => void>(),
    admission,
    registerWorker,
    workerObservations: (name?: string) => admission.workerObservations(name),
    get workers() {
      return admission.workers;
    },

    ...overrides,
    isRunning: vi.fn<MockFunction<FixtureDependencies["isRunning"]>>(
      overrides.isRunning ?? (() => true),
    ),
    isPaused: vi.fn<MockFunction<FixtureDependencies["isPaused"]>>(
      overrides.isPaused ?? (() => false),
    ),
    emit: vi.fn<MockFunction<FixtureDependencies["emit"]>>(
      overrides.emit ??
        (<K extends keyof MonqueEventMap>(event: K, payload: MonqueEventMap[K]) => {
          emitHistory.push({ event, payload });

          return true;
        }),
    ),
    notifyPendingJob: vi.fn<MockFunction<FixtureDependencies["notifyPendingJob"]>>(
      overrides.notifyPendingJob,
    ),
    notifyJobFinished: vi.fn<MockFunction<FixtureDependencies["notifyJobFinished"]>>(
      overrides.notifyJobFinished,
    ),
  };

  return Object.assign(ctx, { mockCollection, emitHistory });
};

/**
 * Create a mock WorkerRegistration for testing.
 *
 * @example
 * ```typescript
 * // Default: resolving handler, concurrency 1, no active jobs
 * const worker = createWorker();
 *
 * // Custom handler and concurrency
 * const worker = createWorker({ handler: vi.fn().mockRejectedValue(new Error('fail')), concurrency: 5 });
 *
 * // Pre-populate active jobs
 * const worker = createWorker({ activeJobs: new Map([['id', job]]) });
 * ```
 */
export const createWorker = (overrides: Partial<WorkerRegistration> = {}): WorkerRegistration => ({
  handler:
    overrides.handler ??
    vi.fn<MockFunction<WorkerRegistration["handler"]>>().mockResolvedValue(undefined),
  concurrency: overrides.concurrency ?? 1,
  ...definedProperty(overrides, "schema"),
  retryOptions: overrides.retryOptions ?? {
    maxRetries: DEFAULT_TEST_OPTIONS.maxRetries,
    baseRetryInterval: DEFAULT_TEST_OPTIONS.baseRetryInterval,
  },
  activeJobs: overrides.activeJobs ?? new Map<string, PersistedJob>(),
});
