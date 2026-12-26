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

class ApplicationError extends NonRetryableError {
  constructor(message: string) {
    super(message);
    this.name = "ApplicationError";
  }
}

describe("errors", () => {
  it.each([
    { name: "MonqueError", create: () => new MonqueError("Test") },
    { name: "AggregationTimeoutError", create: () => new AggregationTimeoutError() },
    { name: "ConnectionError", create: () => new ConnectionError("Test") },
    { name: "InvalidCronError", create: () => new InvalidCronError("bad cron", "Test") },
    { name: "InvalidCursorError", create: () => new InvalidCursorError("Test") },
    {
      name: "InvalidJobIdentifierError",
      create: () => new InvalidJobIdentifierError("name", "bad", "Test"),
    },
    { name: "InvalidJobPriorityError", create: () => new InvalidJobPriorityError() },
    { name: "InvalidJobQueryError", create: () => new InvalidJobQueryError("Test") },
    {
      name: "JobStateError",
      create: () => new JobStateError("Test", "id", "processing", "cancel"),
    },
    { name: "NonRetryableError", create: () => new NonRetryableError("Test") },
    { name: "PayloadTooLargeError", create: () => new PayloadTooLargeError("Test", 2, 1) },
    { name: "PayloadValidationError", create: () => new PayloadValidationError("job", []) },
    { name: "SchedulerStateError", create: () => new SchedulerStateError("Test") },
    { name: "ShutdownTimeoutError", create: () => new ShutdownTimeoutError("Test", []) },
    { name: "WorkerRegistrationError", create: () => new WorkerRegistrationError("Test", "job") },
    { name: "ApplicationError", create: () => new ApplicationError("Test") },
  ])("$name has its own name, and its stack starts at the caller", ({ name, create }) => {
    const error = create();
    const [header, firstFrame] = error.stack?.split("\n") ?? [];

    expect(error).toBeInstanceOf(MonqueError);
    expect(error.name).toBe(name);
    expect(header).toMatch(new RegExp(`^${name}: `, "u"));
    expect(firstFrame).toMatch(/^ +at create /u);
  });
});
