import { describe, expect, it } from "vite-plus/test";

import {
  AggregationTimeoutError,
  ConnectionError,
  InvalidCronError,
  InvalidCursorError,
  InvalidJobIdentifierError,
  JobStateError,
  MonqueError,
  SchedulerStateError,
  ShutdownTimeoutError,
  WorkerRegistrationError,
} from "@/shared";
import { JobFactoryHelpers } from "@tests/factories";

describe("errors", () => {
  it.each([
    { name: "MonqueError", create: () => new MonqueError("Test message") },
    { name: "InvalidCronError", create: () => new InvalidCronError("bad cron", "Test message") },
    { name: "ConnectionError", create: () => new ConnectionError("Test message") },
    { name: "SchedulerStateError", create: () => new SchedulerStateError("Test message") },
    { name: "ShutdownTimeoutError", create: () => new ShutdownTimeoutError("Test message", []) },
    {
      name: "WorkerRegistrationError",
      create: () => new WorkerRegistrationError("Test message", "job"),
    },
    {
      name: "JobStateError",
      create: () => new JobStateError("Test message", "id", "processing", "cancel"),
    },
    { name: "InvalidCursorError", create: () => new InvalidCursorError("Test message") },
    {
      name: "InvalidJobIdentifierError",
      create: () => new InvalidJobIdentifierError("name", "bad", "Test message"),
    },
    { name: "AggregationTimeoutError", create: () => new AggregationTimeoutError("Test message") },
  ])("$name is a MonqueError with its own name in the stack", ({ name, create }) => {
    const error = create();
    expect(error).toMatchObject({ name, message: "Test message" });
    expect(error.stack).toContain(`${name}: Test message`);
    expect(error).toBeInstanceOf(MonqueError);
  });

  it("carries what the caller needs to react", () => {
    const cause = new Error("Original database error");
    const jobs = [JobFactoryHelpers.processing()];
    expect(new InvalidCronError("60 * * * *", "Invalid").expression).toBe("60 * * * *");
    expect(new ConnectionError("Connection failed", { cause }).cause).toBe(cause);
    expect(new ShutdownTimeoutError("Timeout", jobs).incompleteJobs).toStrictEqual(jobs);
    expect(new WorkerRegistrationError("Duplicate worker", "email").jobName).toBe("email");
  });

  it("provides a default aggregation timeout message", () => {
    expect(new AggregationTimeoutError().message).toContain("exceeded 30 second timeout");
  });
});
