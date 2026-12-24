import * as Data from "effect/Data";

/** The adapter could not convert or answer the request. Errors of the API are responses instead. */
export class ManagementTransportError extends Data.TaggedError("ManagementTransportError")<{
  cause: unknown;
}> {}
