import { InvalidJobQueryError } from "@monque/core";
import { createRouterClient, ORPCError } from "@orpc/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { createManagementHandler, ManagementError } from "@/index";
import type { ManagementOptions } from "@/index";
import { createManagementRouter } from "@/orpc";
import {
  createManagementJob,
  createManagementMonque,
  createPage,
  handleManagementGet,
} from "@tests/unit/management-test-utils";

const jobId = "507f1f77bcf86cd799439011";
const otherJobId = "507f1f77bcf86cd799439012";

const postJson = (body: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body,
});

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

  it("recognizes a ManagementError from the other build of the package", async () => {
    vi.resetModules();
    const other = await import("@/errors");
    expect(other.ManagementError).not.toBe(ManagementError);

    const handle = createManagementHandler({
      monque: createManagementMonque(),
      authorize: () => {
        throw new other.ManagementError(401, "Sign in first");
      },
    });

    const response = await handle(new Request("https://ops.example.com/api/v1/jobs"));
    expect(response?.status).toBe(401);
  });

  it.each<[string, string, RequestInit, number]>([
    ["a read", `/api/v1/jobs/${jobId}`, {}, 500],
    ["an RPC call", "/rpc/job", postJson(JSON.stringify({ json: { params: { id: jobId } } })), 500],
    [
      "a selected job",
      "/api/v1/jobs/actions/selected",
      postJson(JSON.stringify({ action: "retry", ids: [jobId] })),
      200,
    ],
  ])("reports the failure of %s to onError", async (_request, path, init, status) => {
    const failure = new Error("Connection lost");
    const reported: unknown[] = [];

    const handle = createManagementHandler({
      monque: createManagementMonque({
        getJob: async () => await Promise.reject(failure),
        retryJob: async () => await Promise.resolve(null),
        retryJobs: async () => await Promise.resolve({ count: 0, errors: [] }),
      }),
      onError: (error) => {
        reported.push(error);
      },
    });

    const response = await handle(new Request(`https://ops.example.com${path}`, init));
    expect(response?.status).toBe(status);
    await expect(response?.text()).resolves.not.toContain("Connection lost");
    expect(reported).toStrictEqual([failure]);
  });

  it("keeps the result of the other jobs if onError fails", async () => {
    const failure = new Error("Connection lost");
    const reportingFailure = new Error("Log service is down");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const handle = createManagementHandler({
      monque: createManagementMonque({
        getJob: async (id) =>
          await (id === jobId ? Promise.reject(failure) : Promise.resolve(createManagementJob())),
        retryJob: async () => await Promise.resolve(createManagementJob()),
        retryJobs: async () => await Promise.resolve({ count: 0, errors: [] }),
      }),
      onError: async () => {
        await Promise.reject(reportingFailure);
      },
    });

    const response = await handle(
      new Request(
        "https://ops.example.com/api/v1/jobs/actions/selected",
        postJson(JSON.stringify({ action: "retry", ids: [jobId, otherJobId] })),
      ),
    );

    await expect(response?.json()).resolves.toStrictEqual({
      count: 1,
      errors: [{ jobId, status: 500, error: "Job action failed" }],
    });
    expect(log).toHaveBeenCalledExactlyOnceWith(failure, reportingFailure);
    log.mockRestore();
  });

  it("does not report an error for the client or of a client that is gone", async () => {
    const client = new AbortController();
    const reported: unknown[] = [];

    const handle = createManagementHandler<string>({
      monque: createManagementMonque({
        getJob: async () => {
          client.abort();

          return await Promise.reject(new Error("Aborted"));
        },
      }),
      authorize: ({ context }) => context === "operator",
      onError: (error) => {
        reported.push(error);
      },
    });

    const url = `https://ops.example.com/api/v1/jobs/${jobId}`;
    const denied = await handle(new Request(url), { context: "viewer" });
    expect(denied?.status).toBe(403);
    await handle(new Request(url, { signal: client.signal }), { context: "operator" });
    expect(reported).toStrictEqual([]);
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
