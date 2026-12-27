import { setImmediate as yieldImmediate } from "node:timers/promises";
import { fromPartial } from "@total-typescript/shoehorn";
import type { Db } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Monque } from "@/index";
import type { MonqueEventMap } from "@/index";
import { createMockContext } from "@tests/factories";

const event = { reason: "No replica set" };

describe("a listener that fails", () => {
  const error = new Error("Listener failed");
  const uncaught = vi.fn<NodeJS.UncaughtExceptionListener>();
  let monque: Monque;
  let outerListeners: NodeJS.UncaughtExceptionListener[];

  const fail = () => {
    throw error;
  };

  beforeEach(() => {
    monque = new Monque(fromPartial<Db>({ collection: () => createMockContext().collection }));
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

  it.each([
    { name: "throws", reportsAtOnce: 1, listener: fail },
    {
      name: "rejects",
      reportsAtOnce: 0,
      listener: async () => {
        await yieldImmediate();
        fail();
      },
    },
  ])(
    "is reported by scheduler:error if it $name, and stops no other listener",
    async ({ listener, reportsAtOnce }) => {
      const onError = vi.fn<(payload: MonqueEventMap["scheduler:error"]) => void>();
      const next = vi.fn<(payload: typeof event) => void>();
      // oxlint-disable-next-line typescript/no-misused-promises, typescript/strict-void-return -- Applications pass async listeners too.
      monque.once("changestream:fallback", listener);
      monque.on("changestream:fallback", next);
      monque.on("scheduler:error", onError);
      const delivered = monque.emit("changestream:fallback", event);
      const reports = onError.mock.calls.length;
      expect({ delivered, reports }).toStrictEqual({ delivered: true, reports: reportsAtOnce });
      expect(next).toHaveBeenCalledExactlyOnceWith(event);
      await vi.waitFor(() => {
        expect(onError).toHaveBeenCalledExactlyOnceWith({ error });
      });
      monque.emit("changestream:fallback", event);
      await yieldImmediate();
      expect(onError).toHaveBeenCalledOnce();
      expect(uncaught).not.toHaveBeenCalled();
    },
  );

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
