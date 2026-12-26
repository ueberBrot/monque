import * as fc from "fast-check";
import { describe, expect, vi, it } from "vite-plus/test";

import { createManagementSurface } from "@/index";
import type { ManagementMonque } from "@/index";

import { createManagementMonque } from "./management-test-utils.js";

const isValidTrustedOrigin = (origin: string): boolean => {
  try {
    createManagementSurface({ monque: createManagementMonque(), trustedOrigins: [origin] });

    return true;
  } catch {
    return false;
  }
};

describe("Management HTTP mutation origins", () => {
  it.each([
    ["POST", "/api/v1/processing/actions/pause"],
    ["POST", "/api/v1/processing/actions/resume"],
    ["POST", "/api/v1/jobs/507f1f77bcf86cd799439011/actions/cancel"],
    ["POST", "/api/v1/jobs/507f1f77bcf86cd799439011/actions/retry"],
    ["POST", "/api/v1/jobs/507f1f77bcf86cd799439011/actions/reschedule"],
    ["POST", "/api/v1/jobs/507f1f77bcf86cd799439011/actions/priority"],
    ["DELETE", "/api/v1/jobs/507f1f77bcf86cd799439011"],
    ["POST", "/api/v1/jobs/actions/cancel"],
    ["POST", "/api/v1/jobs/actions/retry"],
    ["POST", "/api/v1/jobs/actions/delete"],
    ["POST", "/api/v1/jobs/actions/selected"],
  ])("rejects an untrusted origin for %s %s before body decoding", async (method, path) => {
    const getJob = vi.fn<NonNullable<ManagementMonque["getJob"]>>().mockResolvedValue(null);
    const authorize = vi.fn<() => boolean>(() => true);

    const surface = createManagementSurface({
      monque: createManagementMonque({ getJob }, { mutations: true }),
      authorize,
    });

    const init: RequestInit = {
      method,
      headers: { origin: "https://attacker.test", "content-type": "application/json" },
      body: "invalid json",
    };

    const mutation = new Request(`https://ops.example.com${path}`, init);
    const result = await surface.openApiHandler.handle(mutation, { context: {} });

    expect(result.response?.status).toBe(403);
    await expect(result.response?.json()).resolves.toStrictEqual({
      error: "Untrusted request origin",
    });
    expect(mutation.bodyUsed).toBe(false);
    expect(authorize).not.toHaveBeenCalled();
    expect(getJob).not.toHaveBeenCalled();
  });

  it.each([
    "null",
    "https://ops.example.com/",
    "https://ops.example.com/path",
    "https://operator@ops.example.com",
    "https://ops.example.com#fragment",
    "https://ops.example.com?query=1",
    "https://ops.example.com https://attacker.test",
    "https://ops.example.com, https://attacker.test",
    "https://ops.example.com:444",
    "http://ops.example.com",
    "file://ops.example.com",
    "",
  ])("rejects origin %j even with same-origin Fetch Metadata", async (origin) => {
    const deleteJobs = vi
      .fn<NonNullable<ManagementMonque["deleteJobs"]>>()
      .mockResolvedValue({ count: 0, errors: [] });

    const surface = createManagementSurface({ monque: createManagementMonque({ deleteJobs }) });

    const result = await surface.openApiHandler.handle(
      new Request("https://ops.example.com/api/v1/jobs/actions/delete", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
      { context: {} },
    );

    expect(result.response?.status).toBe(403);
    expect(deleteJobs).not.toHaveBeenCalled();
  });

  it.each(["same-site", "cross-site", "invalid"])(
    "rejects originless browser mutations with %s Fetch Metadata",
    async (fetchSite) => {
      const deleteJobs = vi
        .fn<NonNullable<ManagementMonque["deleteJobs"]>>()
        .mockResolvedValue({ count: 0, errors: [] });

      const surface = createManagementSurface({ monque: createManagementMonque({ deleteJobs }) });

      const result = await surface.openApiHandler.handle(
        new Request("https://ops.example.com/api/v1/jobs/actions/delete", {
          method: "POST",
          headers: { "sec-fetch-site": fetchSite },
        }),
        { context: {} },
      );

      expect(result.response?.status).toBe(403);
      expect(deleteJobs).not.toHaveBeenCalled();
    },
  );

  it.each([
    { origin: "https://dashboard.example.com", "sec-fetch-site": "cross-site" },
    {},
    { "sec-fetch-site": "same-origin" },
    { "sec-fetch-site": "none" },
  ])("allows approved browser and server mutations with %j", async (headers) => {
    const deleteJobs = vi
      .fn<NonNullable<ManagementMonque["deleteJobs"]>>()
      .mockResolvedValue({ count: 3, errors: [] });

    const surface = createManagementSurface({
      monque: createManagementMonque({ deleteJobs }),
      trustedOrigins: ["https://dashboard.example.com"],
    });

    const result = await surface.openApiHandler.handle(
      new Request("https://ops.example.com/api/v1/jobs/actions/delete", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: '{"name":"mail"}',
      }),
      { context: {} },
    );

    expect(result.response?.status).toBe(200);
    await expect(result.response?.json()).resolves.toStrictEqual({ count: 3, errors: [] });
    expect(deleteJobs).toHaveBeenCalledWith({ name: "mail" });
  });

  it("allows read routes from untrusted origins", async () => {
    const surface = createManagementSurface({ monque: createManagementMonque() });

    const result = await surface.openApiHandler.handle(
      new Request("https://ops.example.com/api/v1/health", {
        headers: { origin: "https://attacker.test", "sec-fetch-site": "cross-site" },
      }),
      { context: {} },
    );

    expect(result.response?.status).toBe(200);
  });

  it("accepts exactly the origins of HTTP(S) URLs as trusted origins", async () => {
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.webUrl({ withQueryParameters: true, withFragments: true }),
          fc.webUrl().map((url) => new URL(url).origin),
          fc.string(),
          fc.constantFrom(
            "null",
            "*",
            "file://host",
            "https://user@dashboard.example.com",
            "https://*.example.com",
          ),
        ),
        (trustedOrigin) => {
          expect(isValidTrustedOrigin(trustedOrigin)).toBe(
            /^https?:[^*]*$/u.test(trustedOrigin) &&
              URL.parse(trustedOrigin)?.origin === trustedOrigin,
          );
        },
      ),
    );
  });

  it.each([
    ["GET", "http://ops.example.com:3000/api/v1/jobs", 200],
    ["GET", "http://[::1]:3000/api/v1/jobs", 200],
    ["GET", "http://evil.example:3000/api/v1/jobs", 403],
    ["GET", "http://evil.example:3000/api/v1/health", 403],
    ["POST", "http://evil.example:3000/api/v1/jobs/actions/delete", 403],
  ])("answers %s %s with %i if it allows only its own hosts", async (method, url, status) => {
    const surface = createManagementSurface({
      monque: createManagementMonque({}, { mutations: true }),
      allowedHosts: ["ops.example.com", "[::1]"],
    });

    const { response } = await surface.openApiHandler.handle(
      new Request(url, { method, headers: { origin: new URL(url).origin } }),
      { context: {} },
    );

    expect(response?.status).toBe(status);
  });

  it.each([
    "",
    "*.example.com",
    "OPS.example.com",
    "ops.example.com:3000",
    "http://ops.example.com",
  ])("rejects the allowed host %j", (host) => {
    expect(() =>
      createManagementSurface({ monque: createManagementMonque(), allowedHosts: [host] }),
    ).toThrow(new TypeError(`Invalid allowed host: ${host}`));
  });

  it("names the invalid trusted origin", () => {
    expect(() =>
      createManagementSurface({
        monque: createManagementMonque(),
        trustedOrigins: ["https://dashboard.example.com/"],
      }),
    ).toThrow(new TypeError("Invalid trusted origin: https://dashboard.example.com/"));
  });

  it("allows mutations from its own and its trusted origins only", async () => {
    const origins = fc.webUrl().map((url) => new URL(url).origin);

    await fc.assert(
      fc.property(fc.array(origins), origins, origins, async (trusted, own, other) => {
        const surface = createManagementSurface({
          monque: createManagementMonque({}, { mutations: true }),
          trustedOrigins: trusted,
        });

        const statuses = await Promise.all(
          [...trusted, own, other].map(async (origin) => {
            const result = await surface.openApiHandler.handle(
              new Request(`${own}/api/v1/jobs/actions/delete`, {
                method: "POST",
                headers: { origin, "content-type": "application/json" },
                body: '{"name":"mail"}',
              }),
              { context: {} },
            );

            return result.response?.status;
          }),
        );

        expect(statuses).toStrictEqual([
          ...trusted.map(() => 200),
          200,
          other === own || trusted.includes(other) ? 200 : 403,
        ]);
      }),
    );
  });
});
