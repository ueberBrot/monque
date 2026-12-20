import { describe, expect, it } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { checkTrace } from "@test-utils/spock";

describe("scheduler counterexamples", () => {
  it.each([
    { action: "claim_second", first: true, second: true, done: false },
    { action: "claim_first", first: true, second: false, done: false },
    { action: "finish", first: true, second: false, done: true },
    { action: "finish", first: false, second: false, done: false },
  ])(
    "rejects $action with first=$first second=$second done=$done",
    async ({ action, ...state }) => {
      const trace = createTrace({ first: false, second: false, done: false });
      trace.step("claim_first", { first: true, second: false, done: false });
      trace.step(action, state);
      await expect(checkTrace("ownership", trace)).resolves.toMatchObject({
        kind: "diverges",
        line: 3,
      });
    },
  );

  it.each([
    { processing: true, completed: false, stale_event: true },
    { processing: false, completed: true, stale_event: false },
    { processing: false, completed: false, stale_event: false },
  ])(
    "rejects a stale result with processing=$processing completed=$completed stale_event=$stale_event",
    async (state) => {
      const trace = createTrace({ processing: true, completed: false, stale_event: false });
      trace.step("late_result", state);
      await expect(checkTrace("lease", trace)).resolves.toMatchObject({
        kind: "diverges",
        line: 2,
      });
    },
  );

  it.each(["start", "rejected_start", "stop"])(
    "rejects a running scheduler after disposal and %s",
    async (action) => {
      const trace = createTrace({ running: false });
      trace.step("dispose", { running: false });
      trace.step(action, { running: true });
      await expect(checkTrace("lifecycle", trace)).resolves.toMatchObject({
        kind: "diverges",
        line: 3,
      });
    },
  );
});
