import { setImmediate as yieldImmediate } from "node:timers/promises";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Monque } from "@/index";
import type { MonqueEventMap } from "@/index";

const event = { reason: "No replica set" };

describe("a listener that throws", () => {
  const error = new Error("Listener failed");
  const uncaught = vi.fn<NodeJS.UncaughtExceptionListener>();
  let monque: Monque;
  let outerListeners: NodeJS.UncaughtExceptionListener[];

  const fail = () => {
    throw error;
  };

  beforeEach(() => {
    monque = new Monque(fromPartial<Db>({}));
    outerListeners = process.listeners("uncaughtException");
    process.removeAllListeners("uncaughtException");
    process.on("uncaughtException", uncaught.mockReset());
  });

  afterEach(() => {
    process.off("uncaughtException", uncaught);

    for (const listener of outerListeners) {
      process.on("uncaughtException", listener);
    }
  });

  it("is reported by scheduler:error, and does not reach the emitter", async () => {
    const onError = vi.fn<(payload: MonqueEventMap["scheduler:error"]) => void>();
    monque.on("changestream:fallback", fail);
    monque.on("scheduler:error", onError);
    expect(monque.emit("changestream:fallback", event)).toBe(true);
    expect(onError).toHaveBeenCalledExactlyOnceWith({ error });
    await yieldImmediate();
    expect(uncaught).not.toHaveBeenCalled();
  });

  it.each([
    { name: "without a listener for scheduler:error", events: ["changestream:fallback"] },
    {
      name: "if the listener for scheduler:error throws too",
      events: ["changestream:fallback", "scheduler:error"],
    },
  ] as const)("is an uncaught exception $name", async ({ events }) => {
    for (const name of events) {
      monque.on(name, fail);
    }

    monque.emit("changestream:fallback", event);
    expect(uncaught).not.toHaveBeenCalled();
    await yieldImmediate();
    expect(uncaught.mock.calls.map(([thrown]) => thrown)).toStrictEqual([error]);
  });
});
