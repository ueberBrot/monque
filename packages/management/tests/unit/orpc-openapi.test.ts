import { JobStateError } from "@monque/core";
import { beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { createManagementSurface, generateManagementOpenApiDocument } from "@/index";
import type { ManagementMonque, ManagementOptions } from "@/index";
import { createManagementJob, createManagementMonque } from "@tests/unit/management-test-utils";

const reference = (schema: string) => ({
  content: { "application/json": { schema: { $ref: `#/components/schemas/${schema}` } } },
});

const readErrors = ["400", "403", "500"];
const actionErrors = ["400", "403", "409", "413", "500"];
const jobErrors = ["400", "403", "404", "409", "413", "500"];

const id = "0".repeat(24);
const processing = { instanceId: "other" };
const selector = { name: "mail" };
const reschedule = { nextRunAt: "2027-01-01T00:00:00.000Z" };

const routes = [
  ["get", "/health", "getSchedulerHealth", "SchedulerHealth", readErrors, undefined],
  ["get", "/capabilities", "getCapabilities", "Capabilities", readErrors, undefined],
  ["get", "/processing", "getProcessingState", "ProcessingState", readErrors, undefined],
  [
    "post",
    "/processing/actions/pause",
    "pauseProcessing",
    "ProcessingState",
    actionErrors,
    processing,
  ],
  [
    "post",
    "/processing/actions/resume",
    "resumeProcessing",
    "ProcessingState",
    actionErrors,
    processing,
  ],
  ["get", "/queue-views", "listQueueViews", "QueueViewSummaryList", readErrors, undefined],
  ["get", "/jobs/stats", "getJobStats", "QueueStats", readErrors, undefined],
  ["get", "/jobs", "listJobs", "JobCursorPage", readErrors, undefined],
  ["get", "/jobs/{id}", "getJob", "Job", ["400", "403", "404", "500"], undefined],
  ["post", "/jobs/{id}/actions/cancel", "cancelJob", "Job", jobErrors, undefined],
  ["post", "/jobs/{id}/actions/retry", "retryJob", "Job", jobErrors, undefined],
  ["post", "/jobs/{id}/actions/reschedule", "rescheduleJob", "Job", jobErrors, reschedule],
  ["post", "/jobs/{id}/actions/priority", "setJobPriority", "Job", jobErrors, { priority: 1 }],
  ["delete", "/jobs/{id}", "deleteJob", "DeleteJob", jobErrors, undefined],
  ["post", "/jobs/actions/cancel", "cancelJobs", "BulkActionResult", actionErrors, selector],
  ["post", "/jobs/actions/retry", "retryJobs", "BulkActionResult", actionErrors, selector],
  ["post", "/jobs/actions/delete", "deleteJobs", "BulkActionResult", actionErrors, selector],
  [
    "post",
    "/jobs/actions/selected",
    "selectedJobActions",
    "BulkActionResult",
    ["400", "403", "413", "500"],
    { action: "cancel", ids: [id] },
  ],
] as const;

const fail = async () => await Promise.reject(new Error("Database unavailable"));

const refuse = async () =>
  await Promise.reject(new JobStateError("Job was claimed", id, "processing", "cancel"));

const createMonque = (overrides: Partial<ManagementMonque> = {}) =>
  createManagementMonque(
    {
      getProcessingState: () => ({ instanceId: "this", paused: false, globallyPaused: false }),
      pause: vi.fn<NonNullable<ManagementMonque["pause"]>>(),
      resume: vi.fn<NonNullable<ManagementMonque["resume"]>>(),
      setJobPriority: refuse,
      ...overrides,
    },
    { mutations: true },
  );

/** Options and a change of the request that make a route fail, if it can fail in this way. */
const failures: readonly [Partial<ManagementOptions>, { search?: string; body?: string }][] = [
  // The input is not valid.
  [{}, { search: "?unknown=1", body: "{" }],
  [{ allowedHosts: ["ops.example"] }, {}],
  // The job does not exist, or the scheduler is another one.
  [{}, {}],
  // The status of the job does not allow the action.
  [
    {
      monque: createMonque({
        getJob: async () => await Promise.resolve(createManagementJob()),
        cancelJob: refuse,
        retryJob: refuse,
        rescheduleJob: refuse,
        deleteJob: refuse,
        cancelJobs: refuse,
        retryJobs: refuse,
        deleteJobs: refuse,
      }),
    },
    {},
  ],
  [{ maxBodySize: 1 }, {}],
  [{ monque: createMonque({ isRunning: fail }), authorize: fail }, {}],
];

describe("OpenAPI document", () => {
  let document: Awaited<ReturnType<typeof generateManagementOpenApiDocument>>;

  beforeAll(async () => {
    document = await generateManagementOpenApiDocument();
  });

  it.each(routes)("describes %s %s as %s", (method, path, operationId, response, errors) => {
    const operation = document.paths?.[`/api/v1${path}`]?.[method];

    expect(operation?.operationId).toBe(operationId);
    expect(
      (operation?.parameters ?? []).flatMap((entry) =>
        "in" in entry && entry.in === "path" ? [entry.name] : [],
      ),
    ).toStrictEqual(path.includes("{id}") ? ["id"] : []);
    expect(Object.keys(operation?.responses ?? {})).toStrictEqual(["200", ...errors]);
    expect(operation?.responses).toMatchObject({
      "200": reference(response),
      ...Object.fromEntries(errors.map((status) => [status, reference("ManagementError")])),
    });
  });

  it.each(routes)(
    "lists the errors that %s %s returns",
    async (method, path, _id, _dto, errors, body) => {
      const responses = await Promise.all(
        failures.map(async ([options, change]) => {
          const surface = createManagementSurface({ monque: createMonque(), ...options });
          const url = `https://management.example/api/v1${path.replace("{id}", id)}${change.search ?? ""}`;

          const { response } = await surface.openApiHandler.handle(
            new Request(url, {
              method: method.toUpperCase(),
              ...(method !== "get" && {
                headers: { "content-type": "application/json" },
                body: change.body ?? JSON.stringify(body ?? {}),
              }),
            }),
          );

          return response;
        }),
      );

      const statuses = responses.flatMap((response) =>
        response === undefined || response.ok ? [] : [String(response.status)],
      );

      // Only an adapter answers 400 to the health check, if the `Host` header is not valid.
      expect(
        [...new Set([...statuses, ...(path === "/health" ? ["400"] : [])])].toSorted(),
      ).toStrictEqual(errors);
    },
  );

  it.each([
    ["/jobs/actions/cancel", "JobSelector"],
    ["/jobs/actions/retry", "JobSelector"],
    ["/jobs/actions/delete", "JobSelector"],
    ["/jobs/{id}/actions/reschedule", "RescheduleJobRequest"],
    ["/jobs/{id}/actions/priority", "SetJobPriorityRequest"],
  ])("describes the required body of %s as %s", (path, schema) => {
    expect(document.paths?.[`/api/v1${path}`]?.post?.requestBody).toMatchObject({
      required: true,
      ...reference(schema),
    });
  });

  it("describes dates, limits and nullable fields of a job", () => {
    const dateTime = { type: "string", format: "date-time" };
    const nullableDateTime = { anyOf: [dateTime, { type: "null" }] };

    expect(document.components?.schemas?.["Job"]).toMatchObject({
      properties: {
        status: { enum: ["pending", "processing", "completed", "failed", "cancelled"] },
        priority: { type: "integer", minimum: Number.MIN_SAFE_INTEGER },
        nextRunAt: dateTime,
        lockedAt: nullableDateTime,
        claimedBy: { type: ["string", "null"] },
        lastHeartbeat: nullableDateTime,
        leaseExpiresAt: dateTime,
        timezone: { type: "string" },
      },
    });
  });
});
