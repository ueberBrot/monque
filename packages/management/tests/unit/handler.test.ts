import { describe, expect, it } from "vite-plus/test";

import { createManagementHandler } from "@/index";
import type { ManagementHandlerOptions } from "@/index";
import { createManagementMonque, expectJsonResponse } from "@tests/unit/management-test-utils";

const createHandler = (options: Partial<ManagementHandlerOptions> = {}) =>
  createManagementHandler({ monque: createManagementMonque(), ...options });

const request = (path: string, method = "GET") =>
  new Request(`https://ops.example.com${path}`, { method });

describe("routes of the handler", () => {
  it.each([
    [undefined, "/api/v1/health", 200],
    ["/", "/api/v1/health", 200],
    ["/monque", "/monque/api/v1/health", 200],
    ["/monque/", "/monque/api/v1/health", 200],
    ["/monque", "/api/v1/health", undefined],
    ["/monque", "/monque-other/api/v1/health", undefined],
    ["/monque", "/monque", undefined],
    ["/monque", "/monque/api/v1/unknown", undefined],
    ["/monque", "/monque/api/v1/health/", undefined],
    ["/monque", "/monque/api/v1/%68ealth", undefined],
  ])("below the base path %j answer %s with %j", async (basePath, path, status) => {
    const handle = createHandler(basePath === undefined ? {} : { basePath });
    const response = await handle(request(path));
    expect(response?.status).toBe(status);
  });

  it("use the base path of the request before that of the handler", async () => {
    const handle = createHandler({ basePath: "/monque" });
    const options = { basePath: "/tenants/a" };

    const [own, other] = await Promise.all([
      handle(request("/tenants/a/api/v1/health"), options),
      handle(request("/monque/api/v1/health"), options),
    ]);

    expect([own?.status, other?.status]).toStrictEqual([200, undefined]);
  });

  it("reject the prefix option of 1.x", async () => {
    const options = { prefix: "/monque", context: undefined };

    expect(() => createHandler({ readOnly: true, ...options })).toThrow("Use basePath instead");
    await expect(createHandler()(request("/api/v1/health"), options)).rejects.toThrow(
      "Use basePath instead",
    );
  });
});

describe("OpenAPI route", () => {
  it.each<[string, Partial<ManagementHandlerOptions>, string, string]>([
    ["the root", {}, "/openapi.json", "/"],
    ["the base path", { basePath: "/monque" }, "/monque/openapi.json", "/monque"],
    [
      "the configured URL",
      { basePath: "/monque", openApi: { path: "/docs/api", serverUrl: "https://api.example.com" } },
      "/monque/docs/api",
      "https://api.example.com",
    ],
  ])("names %s as its server", async (_server, options, path, url) => {
    const response = await createHandler(options)(request(path));
    await expect(response?.json()).resolves.toMatchObject({
      openapi: "3.1.1",
      servers: [{ url }],
    });
  });

  it.each<[string, Partial<ManagementHandlerOptions>, string]>([
    ["is turned off", { openApi: false }, "GET"],
    ["gets a POST request", {}, "POST"],
  ])("does not answer if it %s", async (_reason, options, method) => {
    await expect(createHandler(options)(request("/openapi.json", method))).resolves.toBeUndefined();
  });

  it("rejects a host that is not allowed", async () => {
    const response = await createHandler({ allowedHosts: ["localhost"] })(request("/openapi.json"));

    expect(response).toBeInstanceOf(Response);
    await expectJsonResponse(response ?? Response.error(), 403, { error: "Unknown request host" });
  });
});
