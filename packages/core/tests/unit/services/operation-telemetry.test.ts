import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vite-plus/test";

import { makeOperationObserver } from "@/scheduler/services/operation-telemetry.js";
import type { MonqueInstrumentation } from "@/scheduler/types.js";
import { createManualClock } from "@tests/setup/clock.js";
import { recordOperations } from "@tests/setup/telemetry.js";

type Observer = MonqueInstrumentation["start"];

const { clock } = createManualClock(0);

const broken = (): never => {
  throw new Error("observer unavailable");
};

const reject = async (): Promise<never> => {
  await Promise.resolve();

  return broken();
};

const ignore = () => {};

const faultyObservers = [
  { fault: "throws when it starts", start: broken },
  { fault: "throws before it runs the operation", start: () => ({ run: broken, end: ignore }) },
  {
    fault: "throws after it runs the operation",
    start: () => ({
      run: (body) => {
        body();
        broken();
      },
      end: ignore,
    }),
  },
  { fault: "never runs the operation", start: () => ({ run: ignore, end: ignore }) },
  {
    fault: "runs the operation twice",
    start: () => ({
      run: (body) => {
        body();
        body();
      },
      end: ignore,
    }),
  },
  {
    fault: "runs the operation later",
    start: () => ({
      run: (body) => {
        queueMicrotask(body);
      },
      end: ignore,
    }),
  },
  {
    fault: "throws when the operation ends",
    start: () => ({
      run: (body) => {
        body();
      },
      end: broken,
    }),
  },
  {
    fault: "rejects while the operation runs and when it ends",
    start: () => ({ run: reject, end: reject }),
  },
] satisfies readonly { readonly fault: string; readonly start: Observer }[];

describe(makeOperationObserver, () => {
  it.each(faultyObservers)(
    "runs an operation once and keeps its result and its error when the observer $fault",
    async ({ start }) => {
      const observe = makeOperationObserver({ start }, clock);
      const failure = new Error("transaction aborted");

      const operation = vi
        .fn<() => Promise<string>>()
        .mockResolvedValueOnce("stored")
        .mockRejectedValueOnce(failure);

      await expect(observe("intake.enqueue", operation)).resolves.toBe("stored");
      await expect(observe("intake.enqueue", operation)).rejects.toBe(failure);
      expect(operation).toHaveBeenCalledTimes(2);
    },
  );

  it("runs an operation once when the observer repeats it while it starts", async () => {
    let repeat = ignore;

    const start: Observer = () => ({
      run: (body) => {
        repeat = body;
        body();
      },
      end: ignore,
    });

    const operation = vi.fn<() => Promise<string>>(async () => {
      repeat();

      return await Promise.resolve("stored");
    });

    await expect(
      makeOperationObserver({ start }, clock)("intake.enqueue", operation),
    ).resolves.toBe("stored");
    expect(operation).toHaveBeenCalledOnce();
  });

  it("keeps the result of an operation when the clock fails", async () => {
    const { find, instrumentation } = recordOperations();
    const observe = makeOperationObserver(instrumentation, { monotonicNow: broken });

    await expect(
      observe("intake.enqueue", async () => await Promise.resolve("stored")),
    ).resolves.toBe("stored");
    expect(find("intake.enqueue")?.result).toStrictEqual({ outcome: "success", durationMs: 0 });
  });

  it("reports the error and the duration of an operation, and rejects with that error", async () => {
    const { find, instrumentation } = recordOperations();
    const manual = createManualClock(0);
    manual.advance(100);
    const error = new Error("not stored");

    const operation = makeOperationObserver(instrumentation, manual.clock)(
      "intake.enqueue",
      async () => {
        manual.advance(25);

        return await Promise.reject(error);
      },
    );

    await expect(operation).rejects.toBe(error);
    expect(find("intake.enqueue")?.result).toStrictEqual({
      error,
      outcome: "failure",
      durationMs: 25,
    });
  });

  it.each<{ error: unknown; outcome: string }>([
    { error: new DOMException("Stopped", "AbortError"), outcome: "interrupted" },
    {
      error: runInNewContext('Object.assign(new Error("Stopped"), { name: "AbortError" })'),
      outcome: "interrupted",
    },
    { error: new DOMException("Too slow", "TimeoutError"), outcome: "failure" },
    { error: undefined, outcome: "failure" },
  ])("reports a worker that throws $error as $outcome", async ({ error, outcome }) => {
    const { find, instrumentation } = recordOperations();

    const operation = makeOperationObserver(instrumentation, clock)("worker", () => {
      // oxlint-disable-next-line typescript/only-throw-error -- A worker can throw any value.
      throw error;
    });

    await expect(operation).rejects.toBe(error);
    expect(find("worker")?.result).toMatchObject({ outcome, error });
  });
});
