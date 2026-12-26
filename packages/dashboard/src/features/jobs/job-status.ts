import type { JobDto } from "@monque/management/contract";

import type { StatusTone } from "@/components/status-badge";

export const JOB_STATUS_META = {
  pending: { label: "Pending", tone: "neutral" },
  processing: { label: "Processing", tone: "info" },
  completed: { label: "Completed", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "neutral" },
} as const satisfies Record<
  JobDto["status"],
  {
    label: string;
    tone: StatusTone;
  }
>;
