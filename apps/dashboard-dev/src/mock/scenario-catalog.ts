import type {
  CapabilitiesDto,
  JobDto,
  QueueStatsDto,
  QueueViewSummaryDto,
  SchedulerHealthDto,
} from "@monque/management/contract";

import { isString } from "../../../../packages/dashboard/src/lib/type-guards.js";

const emailJobName = "send-email";
const billingJobName = "sync-billing";
const webhookJobName = "dispatch-webhook";
const searchJobName = "rebuild-search";

const dashboardDevScenarioIds = [
  "empty-state",
  "pending-jobs",
  "failed-jobs",
  "large-dataset",
  "unauthorized",
  "forbidden",
  "read-only",
  "api-error",
  "mutation-conflict",
] as const;

type DashboardDevScenarioId = (typeof dashboardDevScenarioIds)[number];

interface DashboardDevScenario {
  readonly id: DashboardDevScenarioId;
  readonly label: string;
  readonly description: string;
  readonly health: SchedulerHealthDto;
  readonly capabilities: CapabilitiesDto;
  readonly jobs: readonly JobDto[];
  readonly queueViews: readonly QueueViewSummaryDto[];
  readonly unauthorized?: boolean;
  readonly forbidden?: boolean;
  readonly apiError?: string;
  readonly mutationConflict?: boolean;
}

const isDashboardDevScenarioId = (
  value: string | null | undefined,
): value is DashboardDevScenarioId =>
  isString(value) && dashboardDevScenarioIds.some((scenarioId) => scenarioId === value);

const createScenarioCapabilities = ({
  readOnly,
}: {
  readonly readOnly: boolean;
}): CapabilitiesDto => ({
  readOnly,
  actions: {
    read: true,
    cancel: !readOnly,
    cancelBulk: !readOnly,
    retry: !readOnly,
    retryBulk: !readOnly,
    reschedule: !readOnly,
    setJobPriority: !readOnly,
    delete: !readOnly,
    deleteBulk: !readOnly,
    pause: !readOnly,
    resume: !readOnly,
  },
});

const createQueueStats = (jobs: readonly JobDto[]): QueueStatsDto => {
  const counts: Pick<QueueStatsDto, JobDto["status"]> = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
  };

  for (const { status } of jobs) {
    if (Object.hasOwn(counts, status)) {
      counts[status] += 1;
    }
  }

  return {
    ...counts,
    total: jobs.length,
    avgProcessingDurationMs: counts.processing > 0 ? 42_000 : undefined,
  };
};

const buildQueueViews = (
  jobs: readonly JobDto[],
  workerNames: readonly string[],
): readonly QueueViewSummaryDto[] => {
  const registeredWorkers = new Set(workerNames);
  const queueNames = new Set(registeredWorkers);

  for (const job of jobs) {
    queueNames.add(job.name);
  }

  return [...queueNames]
    .toSorted((left, right) => left.localeCompare(right))
    .map((name, index) => {
      const queueJobs = jobs.filter((job) => job.name === name);
      const stats = createQueueStats(queueJobs);
      const hasRegisteredWorker = registeredWorkers.has(name);

      return {
        name,
        hasRegisteredWorker,
        stats,
        hasPersistedJobs: queueJobs.length > 0,
        worker: hasRegisteredWorker
          ? {
              concurrency: (index % 3) + 1,
              activeCount: queueJobs.filter((job) => job.status === "processing").length,
              paused: false,
              hasSchema: index === 0,
              maxRetries: 3,
              baseRetryInterval: 1000,
              maxBackoffDelay: 60_000,
            }
          : null,
      };
    });
};

const createScenario = (options: {
  readonly id: DashboardDevScenarioId;
  readonly label: string;
  readonly description: string;
  readonly jobs: readonly JobDto[];
  readonly capabilities?: CapabilitiesDto;
  readonly workerNames?: readonly string[];
}): DashboardDevScenario => ({
  id: options.id,
  label: options.label,
  description: options.description,
  health: {
    status: "ok",
    scheduler: {
      healthy: true,
    },
  },
  capabilities: options.capabilities ?? createScenarioCapabilities({ readOnly: false }),
  jobs: options.jobs,
  queueViews: buildQueueViews(options.jobs, options.workerNames ?? []),
});

const createMulberry32 = (seed: number): (() => number) => {
  let current = seed;

  return () => {
    /* oxlint-disable eslint/no-bitwise, unicorn/prefer-math-trunc -- Mulberry32 uses exact signed 32-bit wrapping, XOR, and unsigned shifts. */
    current |= 0;
    current = (current + 1_831_565_813) | 0;
    let mixed = Math.imul(current ^ (current >>> 15), current | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    /* oxlint-enable eslint/no-bitwise, unicorn/prefer-math-trunc */
  };
};

const UNCLAIMED = { lockedAt: null, claimedBy: null, lastHeartbeat: null };

const createClaim = (lockedAt: Date, index: number) => ({
  lockedAt: lockedAt.toISOString(),
  claimedBy: `worker-${(index % 3) + 1}`,
  lastHeartbeat: new Date(lockedAt.getTime() + 30_000).toISOString(),
  heartbeatInterval: 30_000,
  leaseExpiresAt: new Date(lockedAt.getTime() + 330_000).toISOString(),
});

const createGeneratedJobs = (options: {
  readonly seed: number;
  readonly count: number;
  readonly queueNames: readonly string[];
  readonly statuses: readonly JobDto["status"][];
}): readonly JobDto[] => {
  const random = createMulberry32(options.seed);
  const baseTime = Date.parse("2026-06-01T08:00:00.000Z");
  const jobs: JobDto[] = [];

  for (let index = 0; index < options.count; index += 1) {
    const status = options.statuses[index % options.statuses.length] ?? "pending";
    const name = options.queueNames[index % options.queueNames.length] ?? emailJobName;
    const createdAt = new Date(baseTime - index * 3_600_000 - Math.floor(random() * 900_000));
    const updatedAt = new Date(createdAt.getTime() + 60_000 + Math.floor(random() * 120_000));
    const nextRunAt = new Date(baseTime + index * 90_000 + Math.floor(random() * 45_000));
    const failCount = status === "failed" ? 1 + (index % 4) : 0;
    jobs.push({
      name,
      status,
      failCount,
      id: `scenario-${options.seed}-${String(index + 1).padStart(4, "0")}`,
      priority: 0,
      payload: {
        attempt: failCount + 1,
        queue: name,
        seed: options.seed,
        sequence: index + 1,
      },
      nextRunAt: nextRunAt.toISOString(),
      ...(status === "processing" ? createClaim(updatedAt, index) : UNCLAIMED),
      failureReason: status === "failed" ? `Scenario failure ${index + 1}` : null,
      repeatInterval: index % 5 === 0 ? "*/15 * * * *" : undefined,
      timezone: index % 10 === 0 ? "Europe/Berlin" : undefined,
      uniqueKey: index % 4 === 0 ? `${name}:${index + 1}` : undefined,
      createdAt: createdAt.toISOString(),
      updatedAt: updatedAt.toISOString(),
    });
  }

  return jobs;
};

const getDashboardDevScenarioCatalog = (): readonly DashboardDevScenario[] => [
  createScenario({
    id: "empty-state",
    label: "Empty state",
    description: "No persisted jobs yet.",
    jobs: [],
  }),
  createScenario({
    id: "pending-jobs",
    label: "Pending Jobs",
    description: "Queues with waiting and processing work.",
    jobs: createGeneratedJobs({
      seed: 46_001,
      count: 24,
      queueNames: [emailJobName, billingJobName, webhookJobName],
      statuses: ["pending", "pending", "pending", "processing", "completed"],
    }),
    workerNames: [emailJobName, billingJobName],
  }),
  createScenario({
    id: "failed-jobs",
    label: "Failed Jobs",
    description: "Failures with retryable history and a few completed jobs around them.",
    jobs: createGeneratedJobs({
      seed: 46_002,
      count: 18,
      queueNames: [searchJobName, webhookJobName, billingJobName],
      statuses: ["failed", "failed", "failed", "pending", "completed"],
    }),
    workerNames: [searchJobName],
  }),
  createScenario({
    id: "large-dataset",
    label: "Large dataset",
    description: "A wide multi-queue fixture for pagination and filter work.",
    jobs: createGeneratedJobs({
      seed: 46_003,
      count: 180,
      queueNames: [
        emailJobName,
        billingJobName,
        webhookJobName,
        searchJobName,
        "expire-tokens",
        "settle-invoices",
      ],
      statuses: ["pending", "processing", "completed", "failed", "cancelled"],
    }),
    workerNames: [emailJobName, billingJobName, webhookJobName, searchJobName],
  }),
  {
    ...createScenario({
      id: "unauthorized",
      label: "Unauthorized",
      description: "Every Management request returns 401.",
      jobs: createGeneratedJobs({
        seed: 46_004,
        count: 8,
        queueNames: [emailJobName, billingJobName],
        statuses: ["pending", "failed"],
      }),
      workerNames: [emailJobName],
    }),
    unauthorized: true,
  },
  {
    ...createScenario({
      id: "forbidden",
      label: "Forbidden",
      description: "The operator is signed in but denied access to Management routes.",
      jobs: createGeneratedJobs({
        seed: 46_006,
        count: 8,
        queueNames: [emailJobName, billingJobName],
        statuses: ["pending", "failed"],
      }),
      workerNames: [emailJobName],
    }),
    forbidden: true,
  },
  {
    ...createScenario({
      id: "read-only",
      label: "Read only",
      description: "Reads work, but the Management surface exposes only read access.",
      jobs: createGeneratedJobs({
        seed: 46_007,
        count: 10,
        queueNames: [webhookJobName, billingJobName],
        statuses: ["pending", "processing", "completed"],
      }),
      workerNames: [webhookJobName],
    }),
    capabilities: createScenarioCapabilities({ readOnly: true }),
  },
  {
    ...createScenario({
      id: "api-error",
      label: "API error",
      description: "Every Management request returns a generic server error.",
      jobs: createGeneratedJobs({
        seed: 46_008,
        count: 6,
        queueNames: [emailJobName],
        statuses: ["pending", "failed"],
      }),
      workerNames: [emailJobName],
    }),
    apiError: "Management API unavailable for the current dashboard scenario.",
  },
  {
    ...createScenario({
      id: "mutation-conflict",
      label: "Mutation conflict",
      description: "Reads work, but every mutation returns a conflict.",
      jobs: createGeneratedJobs({
        seed: 46_005,
        count: 14,
        queueNames: [webhookJobName, searchJobName, billingJobName],
        statuses: ["failed", "pending", "processing", "completed"],
      }),
      workerNames: [webhookJobName, billingJobName],
    }),
    mutationConflict: true,
  },
];

const getDashboardDevScenario = (
  scenarioId: DashboardDevScenarioId,
): DashboardDevScenario | undefined =>
  getDashboardDevScenarioCatalog().find((scenario) => scenario.id === scenarioId);

export {
  createQueueStats,
  type DashboardDevScenario,
  type DashboardDevScenarioId,
  dashboardDevScenarioIds,
  getDashboardDevScenario,
  getDashboardDevScenarioCatalog,
  isDashboardDevScenarioId,
};
