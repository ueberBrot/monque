import { beforeAll, describe, expect, it } from "vite-plus/test";

import { generateManagementOpenApiDocument } from "@/index";

const reference = (schema: string) => ({
  content: { "application/json": { schema: { $ref: `#/components/schemas/${schema}` } } },
});

const mutationErrors = ["400", "403", "409", "500"] as const;
const jobErrors = ["400", "403", "404", "409", "500"] as const;

describe("OpenAPI document", () => {
  let document: Awaited<ReturnType<typeof generateManagementOpenApiDocument>>;

  beforeAll(async () => {
    document = await generateManagementOpenApiDocument();
  });

  it.each([
    ["get", "/health", "getSchedulerHealth", "SchedulerHealth", []],
    ["get", "/capabilities", "getCapabilities", "Capabilities", []],
    ["get", "/processing", "getProcessingState", "ProcessingState", mutationErrors],
    ["post", "/processing/actions/pause", "pauseProcessing", "ProcessingState", mutationErrors],
    ["post", "/processing/actions/resume", "resumeProcessing", "ProcessingState", mutationErrors],
    ["get", "/queue-views", "listQueueViews", "QueueViewSummaryList", []],
    ["get", "/jobs/stats", "getJobStats", "QueueStats", []],
    ["get", "/jobs", "listJobs", "JobCursorPage", []],
    ["get", "/jobs/{id}", "getJob", "Job", []],
    ["post", "/jobs/{id}/actions/cancel", "cancelJob", "Job", jobErrors],
    ["post", "/jobs/{id}/actions/retry", "retryJob", "Job", jobErrors],
    ["post", "/jobs/{id}/actions/reschedule", "rescheduleJob", "Job", jobErrors],
    ["post", "/jobs/{id}/actions/priority", "setJobPriority", "Job", jobErrors],
    ["delete", "/jobs/{id}", "deleteJob", "DeleteJob", jobErrors],
    ["post", "/jobs/actions/cancel", "cancelJobs", "BulkActionResult", mutationErrors],
    ["post", "/jobs/actions/retry", "retryJobs", "BulkActionResult", mutationErrors],
    ["post", "/jobs/actions/delete", "deleteJobs", "BulkActionResult", mutationErrors],
    ["post", "/jobs/actions/selected", "selectedJobActions", "BulkActionResult", mutationErrors],
  ] as const)("describes %s %s as %s", (method, path, operationId, response, errors) => {
    const operation = document.paths?.[`/api/v1${path}`]?.[method];

    expect(operation?.operationId).toBe(operationId);
    expect(operation?.responses?.["200"]).toMatchObject(reference(response));
    expect(
      (operation?.parameters ?? []).flatMap((entry) =>
        "in" in entry && entry.in === "path" ? [entry.name] : [],
      ),
    ).toStrictEqual(path.includes("{id}") ? ["id"] : []);
    expect(errors.map((status) => operation?.responses?.[status])).toMatchObject(
      errors.map(() => reference("ManagementError")),
    );
  });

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
