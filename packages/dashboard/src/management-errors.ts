import { COMMON_ERROR_STATUSES, ORPCError, ResponseError } from "@orpc/client";
import { z } from "zod";

const ErrorMessageSchema = z.string().min(1).optional().catch(undefined);

const MessageSchema = z.object({ message: ErrorMessageSchema });
const ErrorDataSchema = z.object({ error: ErrorMessageSchema });

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Requests can reject with any value; this function is the parser.
const readManagementError = (error: unknown) => {
  let status: number | undefined;

  if (error instanceof ResponseError) {
    ({ status } = error.response);
  } else if (error instanceof ORPCError) {
    status =
      error.cause instanceof ResponseError
        ? error.cause.response.status
        : Object.entries(COMMON_ERROR_STATUSES).find(([code]) => code === error.code)?.[1];
  }

  const data = error instanceof ORPCError ? ErrorDataSchema.safeParse(error.data) : undefined;

  return {
    status,
    message:
      (data?.success === true ? data.data.error : undefined) ??
      MessageSchema.safeParse(error).data?.message,
  };
};

/** Tells whether the host denies access to the data. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Requests can reject with any value.
const isAccessError = (error: unknown): boolean => {
  const { status } = readManagementError(error);

  return status === 401 || status === 403;
};

type DashboardErrorCode = "unauthorized" | "forbidden" | "not-found" | "error";

type DashboardErrorResource = "health" | "jobs" | "job" | "queue-views";

interface ErrorPresentation {
  readonly title: string;
  readonly description: string;
  readonly tone: "default" | "danger" | "warning";
}

const resolveDashboardApiErrorState = (
  error: Parameters<typeof readManagementError>[0],
  resource: DashboardErrorResource = "health",
  failureTitle?: string,
): ErrorPresentation & {
  readonly code: DashboardErrorCode;
} => {
  const { status, message } = readManagementError(error);

  if (status === 401) {
    return {
      code: "unauthorized",
      title: "Sign in required",
      description: message ?? "Sign in through the host application, then retry.",
      tone: "warning",
    };
  }

  if (status === 403) {
    return {
      code: "forbidden",
      title: "Access denied",
      description: message ?? "You do not have permission to see this page.",
      tone: resource === "jobs" ? "warning" : "danger",
    };
  }

  if (status === 404 && resource === "job") {
    return {
      code: "not-found",
      title: "Job not found",
      description: message ?? "The job was deleted, or the address is wrong.",
      tone: "default",
    };
  }

  const titles = {
    health: "Dashboard data unavailable",
    jobs: "Jobs failed to load",
    job: "Job detail could not be loaded",
    "queue-views": "Queue Views failed to load",
  };

  return {
    code: "error",
    title: failureTitle ?? titles[resource],
    description: message ?? "The data could not be loaded. Check your connection, then retry.",
    tone: "danger",
  };
};

/** A page keeps its loaded data when a refresh fails, unless the host denies access. */
const resolveDashboardReadState = ({
  errors,
  hasData,
  resource,
  failureTitle,
  refreshFailureTitle,
}: {
  readonly errors: readonly unknown[];
  readonly hasData: boolean;
  readonly resource: DashboardErrorResource;
  readonly failureTitle?: string;
  readonly refreshFailureTitle: string;
}) => {
  const readErrors = errors.flatMap((failure) =>
    failure === null
      ? []
      : [
          resolveDashboardApiErrorState(
            failure,
            resource,
            hasData ? refreshFailureTitle : failureTitle,
          ),
        ],
  );

  // A transient failure must not mask revoked access from the other query.
  const error = readErrors.find((state) => state.code !== "error") ?? readErrors[0];

  return { error, showContent: hasData && (!error || error.code === "error") };
};

export {
  isAccessError,
  readManagementError,
  resolveDashboardApiErrorState,
  resolveDashboardReadState,
};
