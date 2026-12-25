import { InvalidJobQueryError } from "@monque/core";
import { createRouterClient, ORPCError } from "@orpc/server";
import { vi, describe, expect, it } from "vite-plus/test";

import { createManagementRouter, createManagementSurface } from "@/index";
import type { ManagementMonque } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  handleManagementGet,
  handleManagementPost,
} from "@tests/unit/management-test-utils";

const failures = [
  undefined,
  { reason: "External failure" },
  new Error("Hook failed"),
  new ORPCError("FORBIDDEN", { message: "Access revoked" }),
];

describe("failures of host code", () => {
  describe.each(["authorization", "facade", "serializer"] as const)("%s failures", (seam) => {
    it.each(failures)("passes on the rejection %s", async (failure) => {
      const job = createManagementJob();
      const rejectFailure = vi.fn<() => Promise<never>>().mockRejectedValue(failure);

      const client = createRouterClient(
        createManagementRouter({
          monque: createManagementMonque({
            getJob: async () =>
              seam === "facade" ? await rejectFailure() : await Promise.resolve(job),
          }),
          authorize: seam === "authorization" ? rejectFailure : () => true,
          serializePayload: async ({ payload }) =>
            seam === "serializer" ? await rejectFailure() : await Promise.resolve(payload),
        }),
        { context: { managementContext: {} } },
      );

      await expect(client.job({ params: { id: job._id.toHexString() } })).rejects.toBe(failure);
    });

    it.each(failures)("passes on the thrown %s", async (failure) => {
      const job = createManagementJob();

      const client = createRouterClient(
        createManagementRouter({
          monque: createManagementMonque({
            // oxlint-disable-next-line typescript/promise-function-async -- This fixture must throw synchronously before returning a Promise.
            getJob: () => {
              if (seam === "facade") {
                // oxlint-disable-next-line typescript/only-throw-error -- Exercise the adapter's arbitrary synchronous failure contract.
                throw failure;
              }

              // oxlint-disable-next-line unicorn/no-useless-promise-resolve-reject -- The facade's success contract returns a native Promise.
              return Promise.resolve(job);
            },
          }),
          authorize: () => {
            if (seam === "authorization") {
              // oxlint-disable-next-line typescript/only-throw-error -- Exercise the adapter's arbitrary synchronous failure contract.
              throw failure;
            }

            return true;
          },
          // oxlint-disable-next-line typescript/promise-function-async -- This fixture must throw synchronously before returning a Promise.
          serializePayload: ({ payload }) => {
            if (seam === "serializer") {
              // oxlint-disable-next-line typescript/only-throw-error -- Exercise the adapter's arbitrary synchronous failure contract.
              throw failure;
            }

            // oxlint-disable-next-line unicorn/no-useless-promise-resolve-reject -- The serializer's success contract returns a native Promise.
            return Promise.resolve(payload);
          },
        }),
        { context: { managementContext: {} } },
      );

      await expect(client.job({ params: { id: job._id.toHexString() } })).rejects.toBe(failure);
    });
  });

  it("starts every parallel authorization check and returns failures without waiting for the others", async () => {
    const gate: PromiseWithResolvers<void> = Promise.withResolvers();
    const checks: string[] = [];

    const surface = createManagementSurface({
      monque: createManagementMonque({}, { mutations: true }),
      parallelCapabilityChecks: true,
      authorize: async ({ action }) => {
        checks.push(action);

        if (action === "read") {
          throw new ORPCError("FORBIDDEN", { message: "Access revoked" });
        }

        await gate.promise;

        return true;
      },
    });

    try {
      await expectJsonResponse(await handleManagementGet(surface, "/api/v1/capabilities"), 403, {
        error: "Access revoked",
      });
      expect(checks).toStrictEqual([
        "read",
        "cancel",
        "cancelBulk",
        "retry",
        "retryBulk",
        "reschedule",
        "delete",
        "deleteBulk",
      ]);
    } finally {
      gate.resolve();
    }
  });

  it("does not blame the client for an error of a serializer", async () => {
    const page = { jobs: [createManagementJob()], cursor: null, hasNextPage: false };

    const surface = createManagementSurface({
      monque: createManagementMonque({
        getJobsWithCursor: async () => await Promise.resolve({ ...page, hasPreviousPage: false }),
      }),
      serializePayload: () => {
        throw new InvalidJobQueryError("Serializer failed");
      },
    });

    const response = await handleManagementGet(surface, "/api/v1/jobs");
    expect(response.status).toBe(500);
  });

  it("starts every page serializer and rejects without waiting for pending serializers", async () => {
    const jobs = [
      createManagementJob({ name: "pending-first" }),
      createManagementJob({ name: "failing" }),
      createManagementJob({ name: "pending-last" }),
    ];

    const failure = new Error("Serializer failed");
    const gate: PromiseWithResolvers<void> = Promise.withResolvers();
    const serialized: string[] = [];

    const client = createRouterClient(
      createManagementRouter({
        monque: createManagementMonque({
          getJobsWithCursor: vi
            .fn<NonNullable<ManagementMonque["getJobsWithCursor"]>>()
            .mockResolvedValue({
              jobs,
              cursor: null,
              hasNextPage: false,
              hasPreviousPage: false,
            }),
        }),
        serializePayload: async ({ job, payload }) => {
          serialized.push(job.name);

          if (job.name === "failing") {
            throw failure;
          }

          return await gate.promise.then(() => payload);
        },
      }),
      { context: { managementContext: {} } },
    );

    try {
      await expect(client.jobs({})).rejects.toBe(failure);
      expect(serialized).toStrictEqual(["pending-first", "failing", "pending-last"]);
    } finally {
      gate.resolve();
    }
  });

  it.each([
    ["CONFLICT", 409],
    ["QUOTA_REACHED", 400],
  ])("reports a facade error %s for every selected job as %i", async (code, status) => {
    const jobs = [createManagementJob(), createManagementJob()];
    const monque = createManagementMonque({}, { mutations: true });
    Object.defineProperty(monque, "deleteJob", {
      get: () => {
        throw new ORPCError(code, { message: "Facade unavailable" });
      },
    });
    const surface = createManagementSurface({ monque });
    const ids = jobs.map((job) => job._id.toHexString());

    await expectJsonResponse(
      await handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
        action: "delete",
        ids,
      }),
      200,
      {
        count: 0,
        errors: ids.map((jobId) => ({ jobId, status, error: "Facade unavailable" })),
      },
    );
  });

  it("hides an unexpected failure of one selected job and runs the others", async () => {
    const jobs = [createManagementJob(), createManagementJob()];

    const monque = createManagementMonque(
      {
        getJob: async (id) =>
          await Promise.resolve(jobs.find((job) => job._id.toHexString() === id) ?? null),
      },
      { mutations: true },
    );

    let reads = 0;
    Object.defineProperty(monque, "deleteJob", {
      get: () => {
        const previousReads = reads;
        reads += 1;

        if (previousReads === 0) {
          throw new Error("private diagnostic");
        }

        return async () => await Promise.resolve(true);
      },
    });
    const surface = createManagementSurface({ monque });
    const ids = jobs.map((job) => job._id.toHexString());

    await expectJsonResponse(
      await handleManagementPost(surface, "/api/v1/jobs/actions/selected", {
        action: "delete",
        ids,
      }),
      200,
      {
        count: 1,
        errors: [{ jobId: ids[0], status: 500, error: "Job action failed" }],
      },
    );
  });
});
