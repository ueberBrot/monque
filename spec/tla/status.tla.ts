import {
  isValidJobStatus,
  isPendingJob,
  isProcessingJob,
  isCompletedJob,
  isFailedJob,
  isCancelledJob,
} from "../../packages/core/src/jobs/guards.ts";

let validClassification = true;

export const classify = (
  status: "pending" | "processing" | "completed" | "cancelled" | "failed" | "other" | "",
) => {
  if (!isValidJobStatus(status)) {
    validClassification = status === "other" || status === "";

    return;
  }

  const timestamp = new Date(0);

  const job = {
    status,
    name: "email",
    data: {},
    failCount: 0,
    nextRunAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };

  const matches = [
    [isPendingJob(job), "pending"],
    [isProcessingJob(job), "processing"],
    [isFailedJob(job), "failed"],
    [isCompletedJob(job), "completed"],
    [isCancelledJob(job), "cancelled"],
  ] as const;

  const selected = matches.filter(([matched]) => matched);
  validClassification = selected.length === 1 && selected[0]?.[1] === status;
};

export const consistentStatus = () => validClassification;
