import type { JobDto } from "@monque/management/contract";

import { isObject, isString } from "@/lib/type-guards";

/** `failCount` does not count an attempt that is running or that succeeded. */
const getJobAttemptCount = (job: Pick<JobDto, "failCount" | "status">): number =>
  job.status === "processing" || job.status === "completed" ? job.failCount + 1 : job.failCount;

const isEmptyPayload = (payload: JobDto["payload"]): boolean =>
  payload === null || payload === "" || (isObject(payload) && Object.keys(payload).length === 0);

const serializePayloadForClipboard = (payload: JobDto["payload"]): string =>
  JSON.stringify(payload, null, 2);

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
