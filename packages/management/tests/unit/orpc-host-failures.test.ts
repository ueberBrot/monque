import { InvalidJobQueryError } from "@monque/core";
import { createRouterClient, ORPCError } from "@orpc/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { createManagementRouter, createManagementSurface } from "@/index";
import type { ManagementOptions, ManagementPayloadSerializer } from "@/index";
import {
  createManagementJob,
  createManagementMonque,
  expectJsonResponse,
  getManagementJobById,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

const seams = ["authorize", "getJob", "serializePayload"] as const;

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Host code can reject with any value.
const readJobWithFailure = async (seam: (typeof seams)[number], failure: unknown) => {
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

  return await client.job({ params: { id: job._id.toHexString() } });
};

describe("failures of host code", () => {
  describe.each(seams)("%s", (seam) => {
    it.each([undefined, new Error("Hook failed")])(
      "passes on the rejection %s",
      async (failure) => {
        await expect(readJobWithFailure(seam, failure)).rejects.toBe(failure);
      },
    );

    it("passes on an ORPCError as a defined error", async () => {
      const details = {
        message: "Access revoked",
        data: { team: "billing" },
        cause: new Error("Session expired"),
      };

      const failure = new ORPCError("FORBIDDEN", details);

      await expect(readJobWithFailure(seam, failure)).rejects.toMatchObject({
        code: "FORBIDDEN",
        defined: true,
        ...details,
      });
    });
  });

  it.each([
    "allowedHosts",
    "authorize",
    "readOnly",
    "serializePayload",
    "serializePayloadByJobName",
    "serializeText",
  ])("does not treat null as a missing %s", (name) => {
    const options: ManagementOptions = { monque: createManagementMonque() };
    Object.defineProperty(options, name, { value: null });

    expect(() => createManagementSurface(options)).toThrow(
      new TypeError(`${name} must not be null`),
    );
  });

  it.each([true, false])(
    "answers 500 without a managementContext for a serializer of a job name (enumerable: %s)",
    async (enumerable) => {
      const job = createManagementJob();
      const serializer = vi.fn<ManagementPayloadSerializer>();

      const surface = createManagementSurface({
        monque: createManagementMonque({ getJob: getManagementJobById(job) }),
        serializePayloadByJobName: Object.defineProperty({}, job.name, {
          value: serializer,
          enumerable,
        }),
      });

      const response = await handleManagementGet(
        surface,
        `/api/v1/jobs/${job._id.toHexString()}`,
        {},
      );

      await expectJsonResponse(response, 500, {
        error:
          "The request has no managementContext. Pass it to handle(), because a hook of the Management Surface reads it.",
      });
      expect(serializer).not.toHaveBeenCalled();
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
