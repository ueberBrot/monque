import type { Collection, ObjectId } from "mongodb";

import { JobStatus } from "@/jobs";
import type { Job } from "@/jobs";
import type { MonqueInstrumentation, MonqueOperation } from "@/scheduler";
import { CLAIM_CLEANUP_FIELDS } from "@/scheduler/services/job-ownership.js";
import { waitFor } from "@test-utils/test-utils";

/** Make a claim expire now, as if its owner stopped renewing it. */
export const expireLease = async (collection: Collection<Job>, _id: ObjectId): Promise<void> => {
  await collection.updateOne({ _id }, { $set: { leaseExpiresAt: new Date(0) } });
};

/** Return a claimed job to pending, as recovery does, without waiting for its lease to expire. */
export const recoverClaim = async (collection: Collection<Job>, _id: ObjectId): Promise<void> => {
  await collection.updateOne(
    { _id },
    { $set: { status: JobStatus.PENDING }, $unset: CLAIM_CLEANUP_FIELDS },
  );
};

/** Waits up to 30 seconds, because a busy machine can stop the database for seconds. */
export const waitUntil = async (condition: () => boolean | Promise<boolean>): Promise<void> => {
  await waitFor(condition, { interval: 5, timeout: 30_000 });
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
