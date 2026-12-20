import * as Data from "effect/Data";

export class HostError extends Data.TaggedError("HostError")<{ readonly message: string }> {}
