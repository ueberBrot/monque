import type { JobDto } from "@monque/management/contract";

import { isBigInt, isJsonContainer, isString } from "@/lib/type-guards";

/** `failCount` does not count an attempt that is running or that succeeded. */
const getJobAttemptCount = (job: Pick<JobDto, "failCount" | "status">): number =>
  job.status === "processing" || job.status === "completed" ? job.failCount + 1 : job.failCount;

const isEmptyPayload = (payload: JobDto["payload"]): boolean => {
  if (payload instanceof Map || payload instanceof Set) {
    return payload.size === 0;
  }

  if (isJsonContainer(payload)) {
    return Object.keys(payload).length === 0;
  }

  return payload === null || payload === "";
};

const serializePayloadForClipboard = (payload: JobDto["payload"]): string =>
  JSON.stringify(
    payload,
    (_key, value: JobDto["payload"]) => {
      // The RPC client restores types that JSON does not have.
      if (value instanceof Map || value instanceof Set) {
        const entries: unknown[] = [...value];

        return entries;
      }

      return isBigInt(value) ? String(value) : value;
    },
    2,
  );

const formatPayloadForDisplay = (payload: JobDto["payload"]): string =>
  isString(payload) ? payload : serializePayloadForClipboard(payload);

const getJobRunLabel = (job: Pick<JobDto, "status">): string =>
  job.status === "pending" ? "Next run" : "Scheduled for";

export {
  formatPayloadForDisplay,
  getJobAttemptCount,
  getJobRunLabel,
  isEmptyPayload,
  serializePayloadForClipboard,
};
