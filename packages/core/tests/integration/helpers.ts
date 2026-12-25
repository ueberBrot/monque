import type { Collection, Db } from "mongodb";
import { vi } from "vite-plus/test";

import type { MonqueInstrumentation, MonqueOperation } from "@/scheduler";
import { waitFor } from "@test-utils/test-utils";

/** Waits up to 30 seconds, because a busy machine can stop the database for seconds. */
export const waitUntil = async (condition: () => boolean | Promise<boolean>): Promise<void> => {
  await waitFor(condition, { interval: 5, timeout: 30_000 });
};

/** The collection that the next scheduler uses, so that a test can observe and change its commands. */
export const spyOnNextCollection = (db: Db, name: string): Collection => {
  const collection = db.collection(name);
  vi.spyOn(db, "collection").mockReturnValueOnce(collection);

  return collection;
};

/** Counts the operations of a scheduler, and calls a listener before the scheduler continues. */
export const createOperationLog = () => {
  let dispatches = 0;
  const ended = new Map<MonqueOperation, number>();
  const listeners = new Map<MonqueOperation, () => void>();
  const countEnded = (operation: MonqueOperation) => ended.get(operation) ?? 0;

  const instrumentation: MonqueInstrumentation = {
    start: (operation) => {
      dispatches += operation === "dispatch" ? 1 : 0;

      return {
        run: (body) => {
          body();
        },
        end: () => {
          dispatches -= operation === "dispatch" ? 1 : 0;
          ended.set(operation, countEnded(operation) + 1);
          listeners.get(operation)?.();
          listeners.delete(operation);
        },
      };
    },
  };

  return {
    instrumentation,
    /** Call `listener` once, when the next operation of this kind ends. */
    onNextEnd: (operation: MonqueOperation, listener: () => void): void => {
      listeners.set(operation, listener);
    },
    /** Run `action`, and wait until one more operation of this kind has ended. */
    waitForEnd: async (operation: MonqueOperation, action: () => void): Promise<void> => {
      const before = countEnded(operation);
      action();
      await waitUntil(() => countEnded(operation) > before);
    },
    /** Whether no claim is on its way. */
    isIdle: () => dispatches === 0,
  };
};
