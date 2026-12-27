import type { ORPCErrorCode } from "@orpc/server";

/** Error code of the RPC protocol for each status. */
const ERROR_CODES = {
  400: "BAD_REQUEST",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "TOO_MANY_REQUESTS",
  503: "SERVICE_UNAVAILABLE",
} as const satisfies Record<number, ORPCErrorCode>;

/** HTTP status of a `ManagementError`. */
export type ManagementErrorStatus = keyof typeof ERROR_CODES;

/**
 * An error that the client of the Management API receives.
 *
 * Throw it from `authorize` or a serializer to choose the status and the message. The client gets `500`
 * without a message for every other error.
 *
 * @example
 * ```typescript
 * authorize: ({ context }) => {
 *   if (!context.user) {
 *     throw new ManagementError(401, "Sign in first");
 *   }
 *
 *   return context.user.role === "operator";
 * },
 * ```
 */
export class ManagementError extends Error {
  public readonly status: ManagementErrorStatus;

  public constructor(status: ManagementErrorStatus, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ManagementError";
    this.status = status;
  }
}

export const errorCodeOf = ({ status }: ManagementError) => ERROR_CODES[status];
