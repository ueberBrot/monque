import type { JobDto } from "@monque/management/contract";
import { AlertTriangle, CalendarClock, CheckCircle2, CircleX, Clock3 } from "lucide-react";

import { StatusBadge } from "@/components/status-badge";

import { JOB_STATUS_META } from "./job-status.js";

const STATUS_ICONS = {
  pending: CalendarClock,
  processing: Clock3,
  completed: CheckCircle2,
  failed: AlertTriangle,
  cancelled: CircleX,
};

export const JobStatusBadge = ({
  status,
  withIcon = false,
}: {
  readonly status: JobDto["status"];
  readonly withIcon?: boolean;
}) => {
  const meta = JOB_STATUS_META[status];
  const Icon = STATUS_ICONS[status];

  return (
    <StatusBadge tone={meta.tone} className={withIcon ? "h-7 gap-1.5 px-2.5" : undefined}>
      {withIcon ? <Icon className="size-3.5" /> : null}
      {meta.label}
    </StatusBadge>
  );
};
