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
    { action: "late_result", processing: true, owned: false, results: 1 },
    { action: "late_result", processing: false, owned: false, results: 1 },
    { action: "late_result", processing: false, owned: false, results: 0 },
    { action: "renew", processing: true, owned: true, results: 0 },
  ])(
    "rejects $action after a reclaim with processing=$processing owned=$owned results=$results",
    async ({ action, ...state }) => {
      const claimed = { processing: true, expired: false, owned: true, results: 0 };
      const trace = createTrace(claimed);
      trace.step("expire", { ...claimed, expired: true });
      trace.step("recover", { ...claimed, processing: false, owned: false });
      trace.step("reclaim", { ...claimed, owned: false });
      trace.step(action, { ...state, expired: false });
      await expect(checkTrace("lease", trace)).resolves.toMatchObject({
        kind: "diverges",
        line: 5,
      });
    },
  );

  it("accepts a result after the lease expires, as long as nobody recovered the job", async () => {
    const claimed = { processing: true, expired: false, owned: true, results: 0 };
    const trace = createTrace(claimed);
    trace.step("expire", { ...claimed, expired: true });
    trace.step("complete", { processing: false, expired: false, owned: false, results: 1 });
    await expect(checkTrace("lease", trace)).resolves.toMatchObject({ kind: "matches" });
  });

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

  it.each([
    { action: "stop", busy: false, draining: false, closed: false },
    { action: "stop", busy: true, draining: false, closed: false },
    { action: "dispose", busy: true, draining: false, closed: true },
  ])(
    "rejects $action with a running job and busy=$busy draining=$draining closed=$closed",
    async ({ action, ...state }) => {
      const idle = { running: false, busy: false, draining: false, closed: false };
      const trace = createTrace(idle);
      trace.step("start", { ...idle, running: true });
      trace.step("begin_job", { ...idle, running: true, busy: true });
      trace.step(action, { ...state, running: false });
      await expect(checkTrace("lifecycle", trace)).resolves.toMatchObject({
        kind: "diverges",
        line: 4,
      });
    },
  );
});

describe("queue counterexamples", () => {
  it.each([
    { action: "write", orders: false, jobs: true },
    { action: "write", orders: true, jobs: false },
    { action: "abort", orders: true, jobs: true },
    { action: "commit", orders: false, jobs: true },
    { action: "commit", orders: true, jobs: false },
  ])("rejects $action with orders=$orders jobs=$jobs", async ({ action, ...state }) => {
    const trace = createTrace({ orders: false, jobs: false });
    trace.step(action, state);
    await expect(checkTrace("transaction", trace)).resolves.toMatchObject({
      kind: "diverges",
      line: 2,
    });
  });
  it.each(["resume_all", "resume_worker"])(
    "rejects admitting work after only %s",
    async (action) => {
      const trace = createTrace({ global_pause: false, blocked: false });
      trace.step("pause_worker", { global_pause: false, blocked: true });
      trace.step("pause_all", { global_pause: true, blocked: true });
      trace.step(action, { blocked: false });
      await expect(checkTrace("admission", trace)).resolves.toMatchObject({
        kind: "diverges",
        line: 4,
      });
    },
  );
  it.each(["retry", "cancel", "remove"])(
    "rejects a deleted job returning after %s",
    async (action) => {
      const trace = createTrace({ pending: true, cancelled: false, deleted: false });
      trace.step("remove", { pending: false, cancelled: false, deleted: true });
      trace.step(action, { pending: true, cancelled: false, deleted: false });
      await expect(checkTrace("management", trace)).resolves.toMatchObject({
        kind: "diverges",
        line: 3,
      });
    },
  );
  it("rejects two active jobs for one key", async () => {
    const trace = createTrace({ active: false, duplicate: false });
    trace.step("enqueue", { active: true, duplicate: false });
    trace.step("enqueue", { active: true, duplicate: true });
    await expect(checkTrace("deduplication", trace)).resolves.toMatchObject({
      kind: "diverges",
      line: 3,
    });
  });
});
