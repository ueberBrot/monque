import { describe, expect, it, vi } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementPayloadSerializer } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  getManagementJobById,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

const serializeAs = (source: string) =>
  vi.fn<ManagementPayloadSerializer>(async () => await Promise.resolve({ source }));

describe("payload serialization", () => {
  it.each(["/api/v1/jobs", "/api/v1/jobs?view=summary", "/api/v1/jobs/"])(
    "serializes the texts of a job in %s",
    async (path) => {
      const job = createManagementJob({ failReason: "Rejected jo@example.com", uniqueKey: "jo" });
      const page = { jobs: [job], cursor: null, hasNextPage: false, hasPreviousPage: false };

      const surface = createManagementSurface({
        monque: createManagementMonque({
          getJobsWithCursor: async () => await Promise.resolve(page),
          getJobSummariesWithCursor: async () => await Promise.resolve(page),
          getJob: getManagementJobById(job),
        }),
        serializeText: async ({ field, text, context }) =>
          await Promise.resolve(
            field === "uniqueKey" ? null : `${text.slice(0, 8)} for ${String(context)}`,
          ),
      });

      const response = await handleManagementGet(
        surface,
        path.endsWith("/") ? `${path}${job._id.toHexString()}` : path,
        { managementContext: "alice" },
      );

      const body = await response.text();
      expect(body).toContain('"failureReason":"Rejected for alice"');
      expect(body).not.toContain("uniqueKey");
    },
  );

  it.each(["list", "detail"])("serializes the payloads of a %s response", async (route) => {
    const job = createManagementJob();
    const page = { jobs: [job], cursor: null, hasNextPage: false, hasPreviousPage: false };

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJobsWithCursor: async () => await Promise.resolve(page),
        getJob: getManagementJobById(job),
      }),
      serializePayload: serializeAs("global"),
    });

    const dto: unknown = expect.objectContaining({ payload: { source: "global" } });

    const response = await handleManagementGet(
      surface,
      route === "list" ? "/api/v1/jobs" : `/api/v1/jobs/${job._id.toHexString()}`,
    );

    await expect(response.json()).resolves.toStrictEqual(
      route === "list" ? { ...page, jobs: [dto] } : dto,
    );
  });

  it("prefers the serializer of the job name and gives it the job and the request context", async () => {
    const job = createManagementJob();
    const context = { role: "admin" };
    const serializePayload = serializeAs("name");
    const serializers: Record<string, ManagementPayloadSerializer> = {};
    // A serializer can redact secrets, so one that is not enumerable counts too.
    Object.defineProperty(serializers, job.name, { value: serializePayload });

    const surface = createManagementSurface({
      monque: createManagementMonque({ getJob: getManagementJobById(job) }),
      serializePayload: serializeAs("global"),
      serializePayloadByJobName: serializers,
    });

    const response = await handleManagementGet(surface, `/api/v1/jobs/${job._id.toHexString()}`, {
      managementContext: context,
    });

    await expect(response.json()).resolves.toMatchObject({ payload: { source: "name" } });
    expect(serializePayload).toHaveBeenCalledExactlyOnceWith({ job, context, payload: job.data });
  });

  it("keeps the object that owns the serializers of the job names", async () => {
    const job = createManagementJob({ name: "mail" });

    const serializers: Record<string, ManagementPayloadSerializer> = {};
    Object.defineProperty(serializers, "hidden", { value: "redacted" });
    Object.defineProperty(serializers, "mail", {
      async value(this: { hidden: string }) {
        return await Promise.resolve(this.hidden);
      },
    });

    const surface = createManagementSurface({
      monque: createManagementMonque({ getJob: getManagementJobById(job) }),
      serializePayloadByJobName: serializers,
    });

    const response = await handleManagementGet(surface, `/api/v1/jobs/${job._id.toHexString()}`);

    await expect(response.json()).resolves.toMatchObject({ payload: "redacted" });
  });

  // `{}` inherits a `constructor`, which would return its input: the job and the request context.
  it.each(["constructor", "__proto__", "send-email"])(
    "uses the global serializer when the job name %s has none of its own",
    async (name) => {
      const job = createManagementJob({ name });
      const serializers: Record<string, ManagementPayloadSerializer> = {};
      Object.defineProperty(serializers, "send-email", { value: undefined });

      const surface = createManagementSurface({
        monque: createManagementMonque({ getJob: getManagementJobById(job) }),
        serializePayload: serializeAs("global"),
        serializePayloadByJobName: serializers,
      });

      const response = await handleManagementGet(surface, `/api/v1/jobs/${job._id.toHexString()}`);
      await expect(response.json()).resolves.toMatchObject({
        name,
        payload: { source: "global" },
      });
    },
  );
});
