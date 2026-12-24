import type { JobDto, QueueStatsDto, QueueViewSummaryDto } from "@monque/management/contract";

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
  readonly label: string;
  readonly jobs: readonly JobDto[];
  readonly queueViews: readonly QueueViewSummaryDto[];
  readonly readOnly?: boolean;
  /** Every request fails with this error. */
  readonly error?: {
    readonly code: "UNAUTHORIZED" | "FORBIDDEN" | "INTERNAL_SERVER_ERROR";
    readonly message: string;
  };
  readonly mutationConflict?: boolean;
}

const isDashboardDevScenarioId = (
  value: string | null | undefined,
): value is DashboardDevScenarioId =>
  isString(value) && dashboardDevScenarioIds.some((scenarioId) => scenarioId === value);

const createQueueStats = (jobs: readonly JobDto[]): QueueStatsDto => {
  const counts: Pick<QueueStatsDto, JobDto["status"]> = {
    pending: 0,
    processing: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
  };

  for (const { status } of jobs) {
    counts[status] += 1;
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

/** Park-Miller generator, so a seed always produces the same jobs. */
const createSeededRandom = (seed: number): (() => number) => {
  const modulus = 2_147_483_647;
  let current = seed;

  return () => {
    current = (current * 48_271) % modulus;

    return current / modulus;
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

const createJobs = (options: {
  readonly seed: number;
  readonly count: number;
  readonly queueNames: readonly string[];
  readonly statuses: readonly JobDto["status"][];
}): JobDto[] => {
  const random = createSeededRandom(options.seed);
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

const createScenario = ({
  workerNames = [],
  ...scenario
}: Omit<DashboardDevScenario, "queueViews"> & {
  readonly workerNames?: readonly string[];
}): DashboardDevScenario => ({
  ...scenario,
  queueViews: buildQueueViews(scenario.jobs, workerNames),
});

const dashboardDevScenarios: Readonly<Record<DashboardDevScenarioId, DashboardDevScenario>> = {
  "empty-state": createScenario({ label: "Empty state", jobs: [] }),
  "pending-jobs": createScenario({
    label: "Pending Jobs",
    jobs: createJobs({
      seed: 46_001,
      count: 24,
      queueNames: [emailJobName, billingJobName, webhookJobName],
      statuses: ["pending", "pending", "pending", "processing", "completed"],
    }),
    workerNames: [emailJobName, billingJobName],
  }),
  "failed-jobs": createScenario({
    label: "Failed Jobs",
    jobs: createJobs({
      seed: 46_002,
      count: 18,
      queueNames: [searchJobName, webhookJobName, billingJobName],
      statuses: ["failed", "failed", "failed", "pending", "completed"],
    }),
    workerNames: [searchJobName],
  }),
  "large-dataset": createScenario({
    label: "Large dataset",
    jobs: createJobs({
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
  unauthorized: createScenario({
    label: "Unauthorized",
    jobs: [],
    error: { code: "UNAUTHORIZED", message: "Sign in to see this scenario." },
  }),
  forbidden: createScenario({
    label: "Forbidden",
    jobs: [],
    error: { code: "FORBIDDEN", message: "You do not have access to this scenario." },
  }),
  "read-only": createScenario({
    label: "Read only",
    jobs: createJobs({
      seed: 46_007,
      count: 10,
      queueNames: [webhookJobName, billingJobName],
      statuses: ["pending", "processing", "completed"],
    }),
    workerNames: [webhookJobName],
    readOnly: true,
  }),
  "api-error": createScenario({
    label: "API error",
    jobs: [],
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "The Management API fails in this scenario.",
    },
  }),
  "mutation-conflict": createScenario({
    label: "Mutation conflict",
    jobs: createJobs({
      seed: 46_005,
      count: 14,
      queueNames: [webhookJobName, searchJobName, billingJobName],
      statuses: ["failed", "pending", "processing", "completed"],
    }),
    workerNames: [webhookJobName, billingJobName],
    mutationConflict: true,
  }),
};

export {
  createQueueStats,
  type DashboardDevScenario,
  type DashboardDevScenarioId,
  dashboardDevScenarioIds,
  dashboardDevScenarios,
  isDashboardDevScenarioId,
};
