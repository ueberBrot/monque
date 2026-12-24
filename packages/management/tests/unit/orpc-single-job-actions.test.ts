import { JobStateError } from "@monque/core";
import type { PersistedJob } from "@monque/core";
import { ObjectId } from "mongodb";
import { describe, expect, it, vi } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementAuthorizationInput, ManagementMonque } from "@/surface";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  getManagementJobById,
  handleManagementDelete,
  handleManagementPost,
} from "@tests/unit/management-test-utils";

const nextRunAt = "2026-02-01T10:30:00.000Z";

const mutations = [
  { route: "cancel", method: "cancelJob", action: "cancel", body: undefined, args: [] },
  { route: "retry", method: "retryJob", action: "retry", body: undefined, args: [] },
  {
    route: "reschedule",
    method: "rescheduleJob",
    action: "reschedule",
    body: { nextRunAt },
    args: [new Date(nextRunAt)],
  },
  {
    route: "priority",
    method: "setJobPriority",
    action: "setJobPriority",
    body: { priority: -7 },
    args: [-7],
  },
] as const;

const mutateTo = (result: PersistedJob | null) =>
  vi.fn<(...args: readonly unknown[]) => Promise<PersistedJob | null>>(
    async () => await Promise.resolve(result),
  );

describe("single job actions", () => {
  it.each(mutations)(
    "runs $method for the authorized job and returns the updated job",
    async ({ action, args, body, method, route }) => {
      const target = createManagementJob();
      const id = target._id.toHexString();
      const updatedAt = new Date("2026-01-01T00:02:00.000Z");
      const mutate = mutateTo({ ...target, updatedAt, status: "cancelled" });
      const authorizations: ManagementAuthorizationInput[] = [];

      const surface = createManagementSurface({
        monque: createManagementMonque({ getJob: getManagementJobById(target), [method]: mutate }),
        authorize: (input) => {
          authorizations.push(input);

          return true;
        },
        serializePayload: async () => await Promise.resolve({ redacted: true }),
      });

      const context = { userId: "operator-1" };

      const response = await handleManagementPost(
        surface,
        `/api/v1/jobs/${id}/actions/${route}`,
        body,
        { managementContext: context },
      );

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({
        id,
        status: "cancelled",
        payload: { redacted: true },
        updatedAt: updatedAt.toISOString(),
      });
      expect(mutate).toHaveBeenCalledExactlyOnceWith(id, ...args);
      expect(authorizations).toStrictEqual([{ action, context, job: target }]);
    },
  );

  it.each(mutations)(
    "reports a job that disappears before $method as not found",
    async ({ body, method, route }) => {
      const target = createManagementJob();

      const surface = createManagementSurface({
        monque: createManagementMonque({
          getJob: getManagementJobById(target),
          [method]: mutateTo(null),
        }),
      });

      const response = await handleManagementPost(
        surface,
        `/api/v1/jobs/${target._id.toHexString()}/actions/${route}`,
        body,
      );

      await expectJsonResponse(response, 404, { error: "Job not found" });
    },
  );

  it.each([
    [true, 200, { deleted: true }],
    [false, 404, { error: "Job not found" }],
  ])("answers a deletion that returns %s with %i", async (deleted, status, body) => {
    const target = createManagementJob();

    const deleteJob = vi
      .fn<NonNullable<ManagementMonque["deleteJob"]>>()
      .mockResolvedValue(deleted);

    const surface = createManagementSurface({
      monque: createManagementMonque({ getJob: getManagementJobById(target), deleteJob }),
    });

    const id = target._id.toHexString();
    await expectJsonResponse(
      await handleManagementDelete(surface, `/api/v1/jobs/${id}`),
      status,
      body,
    );
    expect(deleteJob).toHaveBeenCalledExactlyOnceWith(id);
  });

  it("reports a state conflict of the scheduler", async () => {
    const target = createManagementJob();
    const id = target._id.toHexString();

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJob: getManagementJobById(target),
        cancelJob: vi
          .fn<NonNullable<ManagementMonque["cancelJob"]>>()
          .mockRejectedValue(
            new JobStateError("Cannot cancel processing job", id, "processing", "cancel"),
          ),
      }),
    });

    await expectJsonResponse(
      await handleManagementPost(surface, `/api/v1/jobs/${id}/actions/cancel`),
      409,
      { error: "Cannot cancel processing job" },
    );
  });

  it.each([
    ["not-an-object-id/actions/cancel", undefined, 400, "Invalid job id"],
    [`${new ObjectId().toHexString()}/actions/cancel`, undefined, 404, "Job not found"],
  ])("rejects the job ID in %s before the mutation", async (path, body, status, error) => {
    const cancelJob = mutateTo(createManagementJob());
    const surface = createManagementSurface({ monque: createManagementMonque({ cancelJob }) });
    await expectJsonResponse(
      await handleManagementPost(surface, `/api/v1/jobs/${path}`, body),
      status,
      { error },
    );
    expect(cancelJob).not.toHaveBeenCalled();
  });

  it.each([
    ["reschedule", { nextRunAt: "February 1, 2026 10:30:00" }],
    ["priority", {}],
    ["priority", { priority: null }],
    ["priority", { priority: "2" }],
    ["priority", { priority: 0.5 }],
    ["priority", { priority: Number.MAX_SAFE_INTEGER + 1 }],
    ["priority", { priority: 1, extra: true }],
  ])("rejects the %s body %j before authorization", async (route, body) => {
    const authorize = vi.fn<() => boolean>(() => true);
    const getJob = vi.fn<ManagementMonque["getJob"]>();

    const surface = createManagementSurface({
      monque: createManagementMonque(
        { getJob, setJobPriority: mutateTo(null) },
        { mutations: true },
      ),
      authorize,
    });

    await expectJsonResponse(
      await handleManagementPost(
        surface,
        `/api/v1/jobs/${new ObjectId().toHexString()}/actions/${route}`,
        body,
      ),
      400,
      { error: "Input validation failed" },
    );
    expect(authorize).not.toHaveBeenCalled();
    expect(getJob).not.toHaveBeenCalled();
  });
});
