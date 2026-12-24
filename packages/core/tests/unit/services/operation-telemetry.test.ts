import { it as effectIt } from "@effect/vitest";
import { fromPartial } from "@total-typescript/shoehorn";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";

import {
  makeOperationObserver,
  makeOperationTelemetry,
} from "@/scheduler/services/operation-telemetry.js";
import { createManualClock } from "@tests/setup/clock.js";
import { recordOperations } from "@tests/setup/telemetry.js";

describe("operation telemetry", () => {
  effectIt.effect("waits for the cleanup of an interrupted operation and then reports it", () =>
    Effect.gen(function* interruptedOperation() {
      const { find, instrumentation } = recordOperations();
      const telemetry = makeOperationTelemetry(instrumentation);

      const waiting = yield* telemetry
        .observe("worker", Effect.never.pipe(Effect.ensuring(Effect.sleep(10))))
        .pipe(Effect.forkChild({ startImmediately: true }));

      const interruption = yield* Fiber.interrupt(waiting).pipe(
        Effect.forkChild({ startImmediately: true }),
      );

      expect(find("worker")?.result).toBeUndefined();
      yield* TestClock.adjust(10);
      yield* Fiber.join(interruption);
      const exit = yield* Fiber.await(waiting);
      expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(true);
      expect(find("worker")?.result).toStrictEqual({ outcome: "interrupted", durationMs: 10 });
    }),
  );

  effectIt.effect("cannot interrupt an operation in an uninterruptible region", () =>
    Effect.gen(function* protectedOperation() {
      const { find, instrumentation } = recordOperations();
      const telemetry = makeOperationTelemetry(instrumentation);

      const running = yield* telemetry
        .observe("claim.acquire", Effect.sleep(10))
        .pipe(Effect.uninterruptible, Effect.forkChild({ startImmediately: true }));

      const interruption = yield* Fiber.interrupt(running).pipe(
        Effect.forkChild({ startImmediately: true }),
      );

      yield* TestClock.adjust(10);
      yield* Fiber.join(interruption);
      expect(find("claim.acquire")?.result).toMatchObject({ outcome: "success", durationMs: 10 });
    }),
  );

  it("keeps the result of an operation when the clock fails", () => {
    const { find, instrumentation } = recordOperations();

    const clock = fromPartial<Clock.Clock>({
      monotonicTimeNanosUnsafe: () => {
        throw new Error("clock failed");
      },
    });

    const result = Effect.runSync(
      makeOperationTelemetry(instrumentation)
        .observe("intake.enqueue", Effect.succeed("stored"))
        .pipe(Effect.provideService(Clock.Clock, clock)),
    );

    expect(result).toBe("stored");
    expect(find("intake.enqueue")?.result).toStrictEqual({ outcome: "success", durationMs: 0 });
  });

  it("keeps the result of a plain operation when the clock fails", async () => {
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

  it("reports the error and the duration of a plain operation, and rejects with that error", async () => {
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
