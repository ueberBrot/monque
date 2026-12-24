import { ORPCError, ResponseError } from "@orpc/client";
import { describe, expect, it } from "vite-plus/test";

import { getActionErrorFeedback } from "@/features/jobs/job-actions";
import { readManagementError, resolveDashboardApiErrorState } from "@/management-errors";

describe(resolveDashboardApiErrorState, () => {
  it.each([
    new ORPCError("FORBIDDEN", { message: "Forbidden", data: { error: "Session has expired." } }),
    new ResponseError({
      message: "Session has expired.",
      response: { status: 403, headers: {}, body: { error: "Session has expired." } },
    }),
  ])("preserves the host message across queries, job details and actions", (failure) => {
    expect(readManagementError(failure)).toStrictEqual({
      status: 403,
      message: "Session has expired.",
    });
    expect(resolveDashboardApiErrorState(failure).description).toBe("Session has expired.");
    expect(resolveDashboardApiErrorState(failure, "job")).toMatchObject({
      code: "forbidden",
      description: "Session has expired.",
    });
    expect(getActionErrorFeedback(failure)).toMatchObject({
      title: "Action unavailable",
      description: "Session has expired.",
    });
  });

  it("retains error status when the host sends malformed optional details", () => {
    const failure = new ORPCError("UNAUTHORIZED", { data: { error: 42 }, message: "" });
    expect(readManagementError(failure).status).toBe(401);
    expect(resolveDashboardApiErrorState(failure, "job").code).toBe("unauthorized");
    expect(readManagementError(failure).message).toBeUndefined();
  });

  it.each([undefined, null, "broken", 42, { data: { error: {} } }])(
    "uses contextual fallbacks for an unknown failure: %j",
    (failure) => {
      expect(readManagementError(failure).message).toBeUndefined();
      expect(resolveDashboardApiErrorState(failure, "job").code).toBe("error");
      expect(getActionErrorFeedback(failure).title).toBe("Action failed");
    },
  );

  it.each([
    ["health", "UNAUTHORIZED", "unauthorized", "Authentication required"],
    ["queue-views", "UNAUTHORIZED", "unauthorized", "Authentication required"],
    ["jobs", "UNAUTHORIZED", "unauthorized", "Sign in required"],
    ["job", "UNAUTHORIZED", "unauthorized", "Sign in required"],
    ["health", "FORBIDDEN", "forbidden", "Access denied"],
    ["queue-views", "FORBIDDEN", "forbidden", "Access denied"],
    ["jobs", "FORBIDDEN", "forbidden", "Access denied"],
    ["job", "FORBIDDEN", "forbidden", "Job detail is forbidden"],
    ["health", "NOT_FOUND", "error", "Loading failed"],
    ["queue-views", "NOT_FOUND", "error", "Loading failed"],
    ["jobs", "NOT_FOUND", "error", "Loading failed"],
    ["job", "NOT_FOUND", "not-found", "Job not found"],
    ["job", "INTERNAL_SERVER_ERROR", "error", "Loading failed"],
  ] as const)("presents %s with %s as %s: %s", (resource, status, code, title) => {
    expect(
      resolveDashboardApiErrorState(new ORPCError(status), resource, "Loading failed"),
    ).toMatchObject({ code, title });
  });

  it("preserves ordinary network error messages", () => {
    expect(readManagementError(new Error("Network unavailable")).message).toBe(
      "Network unavailable",
    );
  });

  it("uses the transport status when a host maps a custom error code", () => {
    const failure = new ORPCError("SESSION_EXPIRED", {
      message: "Sign in again",
      cause: new ResponseError({ response: { status: 401, headers: {}, body: {} } }),
    });

    expect(resolveDashboardApiErrorState(failure)).toMatchObject({
      code: "unauthorized",
      description: "Sign in again",
    });
  });
});
