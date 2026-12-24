import { beforeAll, describe, expect, it } from "vite-plus/test";

import { generateManagementOpenApiDocument } from "@/index";

const reference = (schema: string) => ({
  content: { "application/json": { schema: { $ref: `#/components/schemas/${schema}` } } },
});

const mutationErrors = ["400", "403", "409", "500"] as const;
const jobErrors = ["400", "403", "404", "409", "500"] as const;

const safeInteger = {
  type: "integer",
  minimum: -9_007_199_254_740_991,
  maximum: 9_007_199_254_740_991,
};

describe("OpenAPI document", () => {
  let document: Awaited<ReturnType<typeof generateManagementOpenApiDocument>>;

  beforeAll(async () => {
    document = await generateManagementOpenApiDocument();
  });

  it("names the API and its version", () => {
    expect(document.openapi).toBe("3.1.1");
    expect(document.info.title).toBe("Monque Management API");
    expect(document.info.version).toMatch(/^\d+\.\d+\.\d+(?:[-+].+)?$/u);
  });

  it.each([
    ["get", "/health", "getSchedulerHealth", "SchedulerHealth", []],
    ["get", "/capabilities", "getCapabilities", "Capabilities", []],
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
    ["post", "/jobs/actions/selected", "selectedJobActions", "BulkActionResult", ["400", "403"]],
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

  it.each([
    ["BulkActionResult", ["count", "errors"]],
    ["Capabilities", ["readOnly", "actions"]],
    ["DeleteJob", ["deleted"]],
    [
      "Job",
      [
        "id",
        "name",
        "status",
        "priority",
        "payload",
        "nextRunAt",
        "lockedAt",
        "claimedBy",
        "lastHeartbeat",
        "failCount",
        "failureReason",
        "createdAt",
        "updatedAt",
      ],
    ],
    ["JobCursorPage", ["jobs", "cursor", "hasNextPage", "hasPreviousPage"]],
    ["JobSelector", undefined],
    ["ManagementError", ["error"]],
    ["QueueStats", ["pending", "processing", "completed", "failed", "cancelled", "total"]],
    ["QueueViewSummaryList", ["queueViews"]],
    ["RescheduleJobRequest", ["nextRunAt"]],
    ["SchedulerHealth", ["status", "scheduler"]],
    ["SetJobPriorityRequest", ["priority"]],
  ])("closes the schema %s and requires %j", (name, required) => {
    const schema = document.components?.schemas?.[name];
    expect(schema).toMatchObject({ type: "object", additionalProperties: false });
    expect(schema).toHaveProperty("properties");
    expect(Object.entries(schema ?? {}).find(([key]) => key === "required")?.[1]).toStrictEqual(
      required,
    );
  });

  it("describes dates, limits and nullable fields of a job", () => {
    const dateTime = { type: "string", format: "date-time" };
    const nullableDateTime = { anyOf: [dateTime, { type: "null" }] };

    expect(document.components?.schemas?.["Job"]).toMatchObject({
      properties: {
        status: { enum: ["pending", "processing", "completed", "failed", "cancelled"] },
        priority: safeInteger,
        nextRunAt: dateTime,
        lockedAt: nullableDateTime,
        claimedBy: { type: ["string", "null"] },
        lastHeartbeat: nullableDateTime,
        leaseExpiresAt: dateTime,
        timezone: { type: "string" },
      },
    });
  });

  it("describes the limits of a selected priority change", () => {
    const priority: unknown = expect.objectContaining(safeInteger);

    const variants: unknown = expect.arrayContaining([
      expect.objectContaining({
        properties: {
          action: { type: "string", const: "priority" },
          ids: { type: "array", minItems: 1, maxItems: 100, items: { type: "string" } },
          priority,
        },
        required: ["action", "ids", "priority"],
        additionalProperties: false,
      }),
    ]);

    expect(document.paths?.["/api/v1/jobs/actions/selected"]?.post?.requestBody).toMatchObject({
      required: true,
      content: { "application/json": { schema: { oneOf: variants } } },
    });
  });

  it("describes every query parameter of the job list", () => {
    const parameters = document.paths?.["/api/v1/jobs"]?.get?.parameters ?? [];
    const dateTime = { type: "string", format: "date-time" };

    expect(
      Object.fromEntries(
        parameters.flatMap((entry) => ("name" in entry ? [[entry.name, entry.schema]] : [])),
      ),
    ).toMatchObject({
      cursor: { type: "string" },
      limit: { type: "string" },
      view: { enum: ["full", "summary"] },
      name: { type: "string", minLength: 1 },
      status: { anyOf: [{ type: "string" }, { type: "array", minItems: 1 }] },
      createdAtFrom: dateTime,
      createdAtTo: dateTime,
      updatedAtFrom: dateTime,
      updatedAtTo: dateTime,
      nextRunAtFrom: dateTime,
      nextRunAtTo: dateTime,
      sortBy: { enum: ["identifier", "createdAt", "updatedAt", "nextRunAt"] },
      sortDirection: { enum: ["asc", "desc"] },
    });
  });
});
