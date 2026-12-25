import type { Collection } from "mongodb";
import { vi } from "vite-plus/test";

import type { MonqueEventMap } from "@/events";
import type { ResolvedMonqueOptions } from "@/scheduler/options.js";
import { JobOwnership } from "@/scheduler/services/job-ownership.js";
import { makeOperationObserver } from "@/scheduler/services/operation-telemetry.js";
import type { NotifyPendingJob } from "@/scheduler/services/pending-notification-router.js";
import { WorkerAdmission } from "@/scheduler/services/worker-admission.js";
import { systemClock, systemRandom } from "@/scheduler/system-clock.js";
import { withClaimIds } from "@tests/setup/claims.js";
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
  bsonOptions: { ignoreUndefined: false },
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
  maxAttempts: 3,
  baseRetryInterval: 100,
  shutdownTimeout: 5000,
  defaultWorkerConcurrency: 5,
  schedulerInstanceId: "test-instance-id",
  leaseDuration: 10_000,
  heartbeatInterval: 1000,
  maxBackoffDelay: undefined,
  jobRetention: undefined,
  instanceConcurrency: undefined,
  skipIndexCreation: false,
  maxPayloadSize: 16_711_680,
  statsCacheTtl: 5000,
};

interface FixtureDependencies {
  collection: Collection;
  options: ResolvedMonqueOptions;
  instanceId: string;
  admission: WorkerAdmission;
  isRunning: () => boolean;
  isPaused: (name?: string) => boolean;
  emit: <K extends keyof MonqueEventMap>(event: K, payload: MonqueEventMap[K]) => boolean;
  notifyPendingJob: NotifyPendingJob;
  notifyObservedJob: NotifyPendingJob;
}

export const createMockContext = (overrides: Partial<FixtureDependencies> = {}) => {
  const mockCollection = createMockCollection();

  const emitHistory: {
    event: string;
    payload: unknown;
  }[] = [];

  const options = overrides.options ?? { ...DEFAULT_TEST_OPTIONS };
  const admission = overrides.admission ?? new WorkerAdmission(options);

  const storage = {
    options,
    collection: withClaimIds(mockCollection),
    clock: systemClock,
    random: systemRandom,
    observe: makeOperationObserver(undefined, systemClock),
  };

  const ctx = {
    ...storage,
    ownership: new JobOwnership(storage),
    instanceId: "test-instance-id",
    admission,
    workerSummaries: (name?: string) => admission.workerSummaries(name),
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
    notifyObservedJob: vi.fn<MockFunction<FixtureDependencies["notifyObservedJob"]>>(
      overrides.notifyObservedJob,
    ),
  };

  return Object.assign(ctx, { mockCollection, emitHistory });
};
