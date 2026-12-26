import { describe, expect, it } from "vite-plus/test";

import { listDashboardCapabilityStates } from "@/capabilities";

describe(listDashboardCapabilityStates, () => {
  const denied = "Your host application has not enabled this action for you.";

  it.each([
    [false, denied],
    [true, "This dashboard is read-only."],
  ])("explains why an action is unavailable when readOnly is %s", (readOnly, reason) => {
    const actions = {
      read: false,
      cancel: true,
      cancelBulk: false,
      retry: false,
      retryBulk: false,
      reschedule: false,
      setJobPriority: false,
      delete: false,
      deleteBulk: false,
      pause: false,
      resume: false,
    };

    const states = listDashboardCapabilityStates({ readOnly, actions });

    const reasons = new Map(states.map((state) => [state.action, state.reason]));

    expect(states.map(({ action }) => action).toSorted()).toStrictEqual(
      Object.keys(actions).toSorted(),
    );
    expect(states.filter((state) => state.available).map(({ action }) => action)).toStrictEqual([
      "cancel",
    ]);
    expect(reasons.get("cancel")).toBe("Available to you.");
    expect(reasons.get("retry")).toBe(reason);
    expect(reasons.get("read")).toBe(denied);
  });
});
