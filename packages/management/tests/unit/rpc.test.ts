import { createORPCClient, safe } from "@orpc/client";
import { RPCLink } from "@orpc/client/fetch";
import type { RouterContractClient } from "@orpc/contract";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ManagementContract } from "@/contract";
import { createManagementSurface } from "@/index";
import type { ManagementOptions, ManagementMonque } from "@/index";

import {
  createManagementJob,
  createManagementMonque,
  getManagementJobById,
} from "./management-test-utils";

const connect = (
  options: ManagementOptions<{ role: string }>,
  headers: ConstructorParameters<typeof Headers>[0] = {},
) => {
  const surface = createManagementSurface(options);

  const client = createORPCClient<RouterContractClient<ManagementContract>>(
    new RPCLink({
      origin: "https://management.test",
      url: "/custom/rpc",
      fetch: async (url, init) => {
        const request = new Request(url, init);

        for (const [name, value] of new Headers(headers)) {
          request.headers.set(name, value);
        }

        const result = await surface.rpcHandler.handle(request, {
          prefix: "/custom/rpc",
          context: { managementContext: { role: "operator" } },
        });

        if (!result.matched) {
          throw new Error("Unmatched RPC request");
        }

        return result.response;
      },
    }),
  );

  return { surface, client };
};

describe("Management RPC transport", () => {
  it.each(["deny", "throw"])("preserves native RPC errors for %s authorization", async (mode) => {
    const { client } = connect({
      monque: createManagementMonque(),
      authorize: ({ context }) => {
        expect(context.role).toBe("operator");

        if (mode === "throw") {
          throw new Error("private diagnostic");
        }

        return false;
      },
    });

    await expect(client.jobs({})).rejects.toMatchObject({
      code: mode === "deny" ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR",
    });
  });

  it.each([
    [{}, 1, "NOT_FOUND", "Job not found"],
    [{}, 0.5, "BAD_REQUEST", "Input validation failed"],
    [{ readOnly: true }, 1, "FORBIDDEN", "Management surface is read-only"],
    [{ maxBodySize: 2 }, 1, "PAYLOAD_TOO_LARGE", "Payload Too Large"],
  ])(
    "sends a declared error as defined (%j, priority %d, %s)",
    async (options, priority, code, message) => {
      const setJobPriority = vi.fn<NonNullable<ManagementMonque["setJobPriority"]>>();

      const { client } = connect({
        monque: createManagementMonque({ setJobPriority }),
        ...options,
      });

      const { definedError } = await safe(
        client.setJobPriority({ params: { id: "0".repeat(24) }, body: { priority } }),
      );

      expect(definedError).toMatchObject({ code, message });
    },
  );

  it("authorizes an action with its job and redacts the payload", async () => {
    const job = createManagementJob();

    const { client } = connect({
      authorize: ({ action, context, job: target }) => {
        expect(context.role).toBe("operator");

        return action === "read" || (action === "cancel" && target?._id.equals(job._id) === true);
      },
      monque: createManagementMonque({
        getJob: getManagementJobById(job),
        cancelJob: async () => await Promise.resolve(job),
      }),
      serializePayload: async ({ context }) => await Promise.resolve({ role: context.role }),
    });

    const dto = await client.cancelJob({ params: { id: job._id.toHexString() } });
    expect(dto.payload).toStrictEqual({ role: "operator" });
    await expect(client.retryJob({ params: { id: job._id.toHexString() } })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it.each([
    [{ origin: "https://evil.test" }, {}, "FORBIDDEN"],
    [{ "sec-fetch-site": "cross-site" }, {}, "FORBIDDEN"],
    [{}, { maxBodySize: 2 }, "PAYLOAD_TOO_LARGE"],
  ] as const)("protects RPC before scheduler access (%j)", async (headers, options, code) => {
    const getJobsWithCursor = vi.fn<ManagementMonque["getJobsWithCursor"]>();
    const monque = createManagementMonque({ getJobsWithCursor });
    const { client } = connect({ monque, ...options }, headers);
    await expect(client.jobs({})).rejects.toMatchObject({ code });
    expect(getJobsWithCursor).not.toHaveBeenCalled();
  });

  it("allows configured trusted origins and validates RPC inputs", async () => {
    const { client } = connect(
      { monque: createManagementMonque(), trustedOrigins: ["https://host.test"] },
      { origin: "https://host.test" },
    );

    await expect(client.jobs({})).resolves.toMatchObject({ jobs: [] });
    await expect(client.jobs({ limit: "0" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("reads the prefix from a class with getters", async () => {
    class HandleOptions {
      readonly #prefix = "/custom/rpc" as const;
      get prefix() {
        return this.#prefix;
      }
    }

    const { surface } = connect({ monque: createManagementMonque() });
    const request = new Request("https://management.test/custom/rpc/health", { method: "POST" });
    const { matched } = await surface.rpcHandler.handle(request, new HandleOptions());
    expect(matched).toBe(true);
  });

  it("does not mount mutations on GET or match other spellings of a path", async () => {
    const { surface } = connect({ monque: createManagementMonque() });

    await Promise.all(
      [
        "/custom/rpc/cancelJobs",
        "/custom/rpc-other/health",
        "/custom/rpc/%68ealth",
        "/custom/rpc/health/",
      ].map(async (path) => {
        const result = await surface.rpcHandler.handle(
          new Request(`https://management.test${path}`),
          { prefix: "/custom/rpc" },
        );

        expect(result.matched).toBe(false);
      }),
    );
  });
});
