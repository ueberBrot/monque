import { InvalidJobQueryError } from "@monque/core";
import { createRouterClient, ORPCError } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";

import { createManagementRouter, createManagementSurface } from "@/index";
import type { ManagementOptions } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

const failures = [
  undefined,
  new Error("Hook failed"),
  new ORPCError("FORBIDDEN", { message: "Access revoked" }),
];

describe("failures of host code", () => {
  describe.each(["authorize", "getJob", "serializePayload"] as const)("%s", (seam) => {
    it.each(failures)("passes on the rejection %s", async (failure) => {
      const job = createManagementJob();

      const failAt = async <T>(current: typeof seam, result: T): Promise<T> => {
        if (current === seam) {
          // oxlint-disable-next-line typescript/only-throw-error -- Host code can reject with any value.
          throw failure;
        }

        return await Promise.resolve(result);
      };

      const client = createRouterClient(
        createManagementRouter({
          monque: createManagementMonque({ getJob: async () => await failAt("getJob", job) }),
          authorize: async () => await failAt("authorize", true),
          serializePayload: async ({ payload }) => await failAt("serializePayload", payload),
        }),
        { context: { managementContext: {} } },
      );

      await expect(client.job({ params: { id: job._id.toHexString() } })).rejects.toBe(failure);
    });
  });

  it.each(["authorize", "serializePayload", "serializeText"])(
    "does not treat null as a missing %s",
    async (hook) => {
      const job = createManagementJob();
      const getJob = async () => await Promise.resolve(job);
      const options: ManagementOptions = { monque: createManagementMonque({ getJob }) };
      Object.defineProperty(options, hook, { value: null });
      const surface = createManagementSurface(options);

      const response = await handleManagementGet(surface, `/api/v1/jobs/${job._id.toHexString()}`);

      expect(response.status).toBe(500);
    },
  );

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

  it("starts every payload serializer of a page and fails without waiting for the others", async () => {
    const jobs = ["pending-first", "failing", "pending-last"].map((name) =>
      createManagementJob({ name }),
    );

    const failure = new Error("Serializer failed");
    const gate: PromiseWithResolvers<void> = Promise.withResolvers();
    const serialized: string[] = [];

    const client = createRouterClient(
      createManagementRouter({
        monque: createManagementMonque({
          getJobsWithCursor: async () =>
            await Promise.resolve({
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

          await gate.promise;

          return payload;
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
});
