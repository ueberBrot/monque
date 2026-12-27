import { InvalidJobQueryError } from "@monque/core";
import { createRouterClient, ORPCError } from "@orpc/server";
import { describe, expect, it } from "vite-plus/test";

import { createManagementHandler, ManagementError } from "@/index";
import type { ManagementOptions } from "@/index";
import { createManagementRouter } from "@/orpc";
import {
  createManagementJob,
  createManagementMonque,
  createPage,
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
    { context: { hookContext: {} } },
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

    it("passes on a ManagementError as a defined error", async () => {
      const failure = new ManagementError(403, "Access revoked");

      await expect(readJobWithFailure(seam, failure)).rejects.toMatchObject({
        code: "FORBIDDEN",
        defined: true,
        message: "Access revoked",
        cause: failure,
      });
    });

    it("hides the error of another oRPC API", async () => {
      const failure = new ORPCError("FORBIDDEN", { message: "secret policy" });

      await expect(readJobWithFailure(seam, failure)).rejects.toStrictEqual(
        new Error("A hook or the scheduler failed", { cause: failure }),
      );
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

    expect(() => createManagementHandler(options)).toThrow(
      new TypeError(`${name} must not be null`),
    );
  });

  it("does not blame the client for an error of a serializer", async () => {
    const handle = createManagementHandler({
      monque: createManagementMonque({
        listJobs: async () => await Promise.resolve(createPage([createManagementJob()])),
      }),
      serializePayload: () => {
        throw new InvalidJobQueryError("Serializer failed");
      },
    });

    const response = await handleManagementGet(handle, "/api/v1/jobs");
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
          listJobs: async () => await Promise.resolve(createPage(jobs)),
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
      { context: { hookContext: {} } },
    );

    try {
      await expect(client.jobs({})).rejects.toBe(failure);
      expect(serialized).toStrictEqual(["pending-first", "failing", "pending-last"]);
    } finally {
      gate.resolve();
    }
  });
});
