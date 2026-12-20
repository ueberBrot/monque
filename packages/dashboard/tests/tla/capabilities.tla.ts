import type { CapabilityActionsDto } from "@monque/management/contract";

import { listDashboardCapabilityStates } from "../../src/capabilities.ts";

let consistent = true;

export const render = (
  actions: Omit<CapabilityActionsDto, "pause" | "resume">,
  readOnly: boolean,
) => {
  const entries = listDashboardCapabilityStates({ actions, readOnly });
  consistent =
    entries.length === 9 &&
    entries.every(({ action, available, reason, label }) => {
      const disabled = readOnly && !available && action !== "read";

      return (
        available === Boolean(actions[action]) &&
        label.length > 0 &&
        reason.includes("read-only") === disabled
      );
    });
};

export const consistentLabels = () => consistent;
