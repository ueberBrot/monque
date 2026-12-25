import { describe, expect, it } from "vite-plus/test";

import {
  AggregationTimeoutError,
  ConnectionError,
  InvalidCronError,
  InvalidCursorError,
  InvalidJobIdentifierError,
  InvalidJobPriorityError,
  InvalidJobQueryError,
  JobStateError,
  MonqueError,
  NonRetryableError,
  PayloadTooLargeError,
  PayloadValidationError,
  SchedulerStateError,
  ShutdownTimeoutError,
  WorkerRegistrationError,
} from "@/shared";

describe("errors", () => {
  it.each([
    { name: "MonqueError", error: new MonqueError("Test") },
    { name: "AggregationTimeoutError", error: new AggregationTimeoutError() },
    { name: "ConnectionError", error: new ConnectionError("Test") },
    { name: "InvalidCronError", error: new InvalidCronError("bad cron", "Test") },
    { name: "InvalidCursorError", error: new InvalidCursorError("Test") },
    {
      name: "InvalidJobIdentifierError",
      error: new InvalidJobIdentifierError("name", "bad", "Test"),
    },
    { name: "InvalidJobPriorityError", error: new InvalidJobPriorityError() },
    { name: "InvalidJobQueryError", error: new InvalidJobQueryError("Test") },
    { name: "JobStateError", error: new JobStateError("Test", "id", "processing", "cancel") },
    { name: "NonRetryableError", error: new NonRetryableError("Test") },
    { name: "PayloadTooLargeError", error: new PayloadTooLargeError("Test", 2, 1) },
    { name: "PayloadValidationError", error: new PayloadValidationError("job", []) },
    { name: "SchedulerStateError", error: new SchedulerStateError("Test") },
    { name: "ShutdownTimeoutError", error: new ShutdownTimeoutError("Test", []) },
    { name: "WorkerRegistrationError", error: new WorkerRegistrationError("Test", "job") },
  ])("$name is a MonqueError with its own name", ({ name, error }) => {
    expect(error).toBeInstanceOf(MonqueError);
    expect(error.name).toBe(name);
    expect(error.stack).toMatch(new RegExp(`^${name}: `, "u"));
  });
});
