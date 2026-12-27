import { describe, expect, it } from "vite-plus/test";
import { createTrace } from "vitest-spock";

import { checkTrace } from "@test-utils/spock";

type State = Record<string, boolean | number>;

interface Counterexample {
  fault: string;
  model: string;
  /** The last step is the wrong one. A step lists only the fields that it changes. */
  steps: [action: string, changes: State][];
  start: State;
}

const lease = { processing: true, expired: false, owned: true, results: 0 };
const lifecycle = { running: false, busy: false, draining: false, closed: false };
const changeStream = { running: false, connected: false, waiting: false, fallback: false };

const lostClaim: Counterexample["steps"] = [
  ["expire", { expired: true }],
  ["recover", { processing: false, expired: false, owned: false }],
  ["reclaim", { processing: true }],
];

const busyWorker: Counterexample["steps"] = [
  ["start", { running: true }],
  ["begin_job", { busy: true }],
];

const failedStream: Counterexample["steps"] = [
  ["disconnect", { connected: false, waiting: true }],
  ["reconnect", { connected: true, waiting: false }],
];

const counterexamples: Counterexample[] = [
  {
    fault: "a disposal that ends during the initialization",
    model: "initialization",
    start: { open: false, ready: false, disposed: false, closed: false },
    steps: [
      ["initialize_and_dispose", { open: true, disposed: true }],
      ["dispose", { closed: true }],
    ],
  },
  {
    fault: "a second claim on a claimed job",
    model: "ownership",
    start: { first: false, second: false, done: false },
    steps: [
      ["claim_first", { first: true }],
      ["claim_second", { first: false, second: true }],
    ],
  },
  {
    fault: "a result of a lost claim that completes the job",
    model: "lease",
    start: lease,
    steps: [...lostClaim, ["late_result", { processing: false, results: 1 }]],
  },
  {
    fault: "a lost claim that owns the job again",
    model: "lease",
    start: lease,
    steps: [...lostClaim, ["renew", { owned: true }]],
  },
  {
    fault: "a paused scheduler that resumes with one of its workers",
    model: "admission",
    start: { global_pause: false, local_pause: false, blocked: false },
    steps: [
      ["pause_all", { global_pause: true, blocked: true }],
      ["resume_worker", { blocked: false }],
    ],
  },
  {
    fault: "a retry next to an active job with the same unique key",
    model: "deduplication",
    start: { active: false, duplicate: false },
    steps: [
      ["enqueue", { active: true }],
      ["retry", { duplicate: true }],
    ],
  },
  {
    fault: "a start after disposal",
    model: "lifecycle",
    start: lifecycle,
    steps: [
      ["dispose", { closed: true }],
      ["start", { running: true }],
    ],
  },
  {
    fault: "a stop that does not wait for the running job",
    model: "lifecycle",
    start: lifecycle,
    steps: [...busyWorker, ["stop", { running: false }]],
  },
  {
    fault: "a job that still waits after it became due",
    model: "wakeup",
    start: { running: false, due: false, in_one: false },
    steps: [
      ["start", { running: true }],
      ["enqueue_in_one", { in_one: true }],
      ["tick", { due: true, in_one: false }],
    ],
  },
  {
    fault: "a fifth stream although the server never answered",
    model: "change_stream",
    start: changeStream,
    steps: [
      ["start", { running: true, connected: true }],
      ...failedStream,
      ...failedStream,
      ...failedStream,
      ["disconnect", { connected: false, waiting: true }],
    ],
  },
  {
    fault: "a waiting job next to a free slot",
    model: "concurrency",
    start: { first_waiting: 0, first_running: 0 },
    steps: [
      ["enqueue_first", { first_waiting: 1 }],
      ["enqueue_first", { first_waiting: 2 }],
      ["settle", { first_waiting: 1, first_running: 1 }],
    ],
  },
  {
    fault: "a lost job",
    model: "concurrency",
    start: { first_waiting: 0, first_running: 0 },
    steps: [
      ["enqueue_first", { first_waiting: 1 }],
      ["enqueue_first", { first_waiting: 2 }],
      ["settle", { first_waiting: 0, first_running: 1 }],
    ],
  },
  {
    fault: "an aborted transaction that keeps its writes",
    model: "transaction",
    start: { orders: false, jobs: false },
    steps: [["abort", { orders: true, jobs: true }]],
  },
  {
    fault: "a completed run that uses the cron expression of its claim",
    model: "recurrence",
    start: { other: false, other_date: false, running: false, retrying: false },
    steps: [
      ["claim", { running: true }],
      ["change", { other: true }],
      ["complete", { running: false }],
    ],
  },
  {
    fault: "a deleted job that a retry brings back",
    model: "management",
    start: { pending: true, cancelled: false, deleted: false },
    steps: [
      ["remove", { pending: false, deleted: true }],
      ["retry", { pending: true, deleted: false }],
    ],
  },
];

describe("models", () => {
  it.each(counterexamples)("$model rejects $fault", async ({ model, start, steps }) => {
    const trace = createTrace(start);
    const state = { ...start };

    for (const [action, changes] of steps) {
      Object.assign(state, changes);
      trace.step(action, { ...state });
    }

    await expect(checkTrace(model, trace)).resolves.toMatchObject({
      kind: "diverges",
      line: steps.length + 1,
    });
  });

  it("lease accepts a result after the lease expires, as long as nobody recovered the job", async () => {
    const trace = createTrace(lease);
    trace.step("expire", { ...lease, expired: true });
    trace.step("complete", { processing: false, expired: false, owned: false, results: 1 });
    await expect(checkTrace("lease", trace)).resolves.toMatchObject({ kind: "matches" });
  });
});
