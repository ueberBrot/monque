import { listDashboardCapabilityStates } from "../../../packages/dashboard/src/capabilities.ts";

let consistent = true;

export const render = (
  read: boolean,
  cancel: boolean,
  cancelBulk: boolean,
  retry: boolean,
  retryBulk: boolean,
  reschedule: boolean,
  priority: 0 | 1 | 2,
  del: boolean,
  deleteBulk: boolean,
  readOnly: boolean,
) => {
  const required = {
    read,
    cancel,
    cancelBulk,
    retry,
    retryBulk,
    reschedule,
    deleteBulk,
    delete: del,
  };

  const actions = priority === 0 ? required : { ...required, setJobPriority: priority === 2 };
  const entries = listDashboardCapabilityStates({ actions, readOnly });
  consistent =
    entries.length === 9 &&
    entries.every((entry) => {
      const readOnlyReason = readOnly && !entry.available && entry.action !== "read";
      const available = entry.action === "setJobPriority" ? priority === 2 : required[entry.action];

      return (
        entry.available === available &&
        entry.label.length > 0 &&
        entry.reason.includes("read-only") === readOnlyReason
      );
    });
};

export const consistentLabels = () => consistent;
