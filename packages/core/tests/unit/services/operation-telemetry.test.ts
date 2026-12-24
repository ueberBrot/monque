import { describe, expect, it } from "vite-plus/test";

import { makeOperationObserver } from "@/scheduler/services/operation-telemetry.js";
import { createManualClock } from "@tests/setup/clock.js";
import { recordOperations } from "@tests/setup/telemetry.js";

describe("operation telemetry", () => {
  it("keeps the result of an operation when the clock fails", async () => {
    const { find, instrumentation } = recordOperations();

    const observe = makeOperationObserver(instrumentation, {
      monotonicNow: () => {
        throw new Error("clock failed");
      },
    });

    const result = await observe("intake.enqueue", async () => await Promise.resolve("stored"));

    expect(result).toBe("stored");
    expect(find("intake.enqueue")?.result).toStrictEqual({ outcome: "success", durationMs: 0 });
  });

  it("reports the error and the duration of an operation, and rejects with that error", async () => {
    const { find, instrumentation } = recordOperations();
    const { clock, advance } = createManualClock(0);
    advance(100);
    const observe = makeOperationObserver(instrumentation, clock);
    const error = new Error("not stored");

    const operation = observe("intake.enqueue", async () => {
      advance(25);

      return await Promise.reject(error);
    });

    await expect(operation).rejects.toBe(error);
    expect(find("intake.enqueue")?.result).toStrictEqual({
      error,
      outcome: "failure",
      durationMs: 25,
    });
  });

  it("keeps the error of a plain operation that throws at once", async () => {
    const { find, instrumentation } = recordOperations();
    const error = new Error("not started");

    const operation = makeOperationObserver(instrumentation, createManualClock(0).clock)(
      "intake.enqueue",
      () => {
        throw error;
      },
    );

    await expect(operation).rejects.toBe(error);
    expect(find("intake.enqueue")?.result).toMatchObject({ error, outcome: "failure" });
  });
});
