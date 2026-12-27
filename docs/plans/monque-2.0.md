# Monque 2.0: plain TypeScript core, separate Effect packages

## What changes

- Only packages with `effect` in their name depend on Effect. `@monque/core` and `@monque/management` become plain async TypeScript.
- A new package, `@monque/effect`, replaces `@monque/core/effect`, `monque.effects` and `Monque.scoped`. It feels native: the app's `Clock`, `Random`, `Tracer` and metrics drive the scheduler.
- Core offers a small plain contract for adapters: an abort signal, a clock, a random source and a telemetry hook.
- Workers receive an `AbortSignal`, so any worker can react to shutdown.
- Core's OpenTelemetry support needs only `@opentelemetry/api`, as an optional peer. `@monque/effect` has no OpenTelemetry dependency.
- Deprecated options and compatibility code are deleted.
- Renewable leases become the default, so a long job is no longer started twice. `leaseDuration` is the only recovery setting left.
- `getJobsWithCursor` replaces `getJobs`.
- Every package exports only what apps use.
- Random-sequence tests, checked against the Spock models, guard the ports. Tests built on a mocked collection go away.
- Lint suppressions are reviewed in every file that a PR touches.
- All published packages share one version, starting at `2.0.0`.

| Plain TypeScript                                                          | Effect version              |
| ------------------------------------------------------------------------- | --------------------------- |
| `@monque/core`                                                            | `@monque/effect` (new)      |
| `@monque/management`                                                      | `@monque/management-effect` |
| `@monque/dashboard`                                                       | `@monque/dashboard-effect`  |
| `@monque/management-express`, `@monque/dashboard-express`, `@monque/tsed` | none                        |

### Targets

Trunk is `762ac1e`. Install and load numbers come from the published `1.22.0` and `1.16.1`, the last version without Effect.

| Measure                                         | 1.16.1       | 1.22.0      | 2.0 fails above                        |
| ----------------------------------------------- | ------------ | ----------- | -------------------------------------- |
| `node_modules` for core and `mongodb`           | 14 MB        | 102 MB      | 20 MB                                  |
| `node_modules` for the Express management stack | not measured | 120 MB      | 40 MB                                  |
| Import of core after `mongodb`                  | about 8 ms   | about 95 ms | 20 ms                                  |
| Heap added by that import                       | 1.6 MB       | 12.4 MB     | 3 MB                                   |
| Bundled and gzipped, without `mongodb`          | 44 KB        | 95 KB       | 60 KB                                  |
| Scheduler CPU per job                           | 0.58 ms      | 0.88 ms     | the trunk median from the same session |

CPU per job is the median of ten alternating rounds with 2,000 empty jobs each. The ranges were 0.49 to 0.85 ms and 0.78 to 1.29 ms. Some of the added CPU may come from features added after 1.16.1, not from Effect.

## Landing order

| PR  | Change                                                      | Waits for           | Maintainer review |
| --- | ----------------------------------------------------------- | ------------------- | ----------------- |
| V1  | Measurement scripts and ADR                                 | none                | no                |
| T1  | Random-sequence tests, and no Effect in core's test data    | V1                  | no                |
| V2  | Remove 1.x leftovers                                        | V1, release PR #726 | no                |
| L1  | Renewable leases by default                                 | V2, T1              | yes               |
| V3  | Abort signal and the adapter contract                       | V1                  | yes               |
| V4  | Native `@monque/effect`, and no Effect in core's public API | V3                  | yes               |
| V5  | One telemetry hook, for OpenTelemetry and for Effect        | V4                  | yes               |
| V6  | Plain queries and job management                            | V2, V4, T1          | no                |
| V7  | Plain intake and ownership                                  | V5, L1              | no                |
| V8  | Plain wakeups and maintenance                               | V4, L1              | no                |
| V9  | Plain execution and lifecycle, `effect` leaves core         | V6, V7, V8          | yes               |
| V10 | Plain management                                            | V2, V4              | yes               |
| V11 | Lint review of packages that no other PR touches            | V1                  | no                |
| C1  | Cleanup of core and `@monque/effect`                        | V9, V11             | no                |
| C2  | Cleanup of the other packages, the docs and the examples    | V10, V11            | no                |
| V12 | Dependency rule and final lint configuration                | C1, C2              | no                |
| V13 | `2.0.0-next.0`                                              | V12                 | yes               |

```mermaid
graph LR
  V1 --> T1 & V2 & V3 & V11
  V2 & T1 --> L1
  T1 --> V6
  L1 --> V7 & V8
  V3 --> V4
  V4 --> V5 & V6 & V8 & V10
  V2 --> V6 & V10
  V5 --> V7
  V6 & V7 & V8 --> V9
  V9 & V11 --> C1
  V10 & V11 --> C2
  C1 & C2 --> V12 --> V13
```

T1, V2, V3 and V11 can run at the same time after V1. V5, V6, V8 and V10 can run at the same time after V4, once their other prerequisites have landed. V6, V7 and V8 each edit a few wiring lines in `runtime.ts` and `monque.ts`. The later PR rebases.

### Release rules while this runs

- Merge release PR #726 before V2, so that 1.x ends cleanly.
- `main` holds 2.0 work from V2 onwards. Do not merge the automatic "chore: update versions" PR until V13.
- If 1.x needs a fix, use the branch `release/1.x`. It has its own `publish.yml`.

## Boxes that apply to every PR

These boxes are part of each section below.

- [ ] **Unit.** `vp run check` and `vp run test:unit` pass. `test:integration` passes for each package whose database or adapter behavior changed.
- [ ] **Tests.** Tests for a ported module drive the public `Monque` API where they can. Delete tests that only check Effect internals. Before deleting any other test, break the code it covers and confirm that a remaining test fails. Name every deleted test in the PR, with the test that now covers its behavior.
- [ ] **Lint.** For each file the PR edits:
  1. Delete every inline suppression, and every `vite.config.ts` override that names the file.
  2. Run `vp exec effect-tsgo vp lint`.
  3. Fix the code.
  4. Restore a suppression only for a false positive or a public contract that the rule contradicts. List each one with its reason in the PR.
- [ ] **Leftovers.** The edited files contain no compatibility branch for a 1.x API.
- [ ] **Changeset.** User-facing changes have a `major` changeset that includes the migration step.

Some rules contradict a framework, for example Ts.ED decorator names, Express 5 async handlers, or the public `EventEmitter`. Configure those once, by folder, with a reason.

## V1: measurement scripts and ADR

- [x] **Files:** `packages/verification/benchmarks/**`, `scripts/lint-audit.mts`, `vite.config.ts`, `docs/adr/0010-plain-core-effect-adapters.md`.
- [x] **Change:** Add three commands that later PRs run:
  - `vp run benchmark:footprint` prints install size, import time, heap and bundle size.
  - `vp run benchmark:cpu` prints CPU time and MongoDB commands per job. It can compare two builds.
  - `vp run lint:audit` counts all lint findings without suppressions. It keeps the Vitest spacing and matcher rules off.
- [x] **Lint:** Remove two rule exceptions that hide nothing: `sonarjs/no-redundant-optional` and `effecttsgo/global-error-in-effect-failure`.
- [x] **Live:** The footprint script reports 102 MB for trunk. The lint audit reports 1,088 findings.
- [x] **Perf:** Trunk needs 0.88 ms CPU per job (0.78 to 1.29) and 2.72 commands per job (2.68 to 2.78).

## T1: random-sequence tests

Today's tests miss bugs that depend on the order of calls. We made `pause("email")` do nothing while the whole scheduler is paused, and all 1,129 core tests still passed. A random-sequence test found the bug and reduced it to `pause_all, pause_worker, resume_all`.

The test generates actions with fast-check, runs them on a real `Monque` instance, and checks each step against `spec/admission.spock`.

- [x] **Files:** `package.json` (catalog), `packages/core/package.json`, core `tests/**`, `spec/*.spock`, `.semguard/rules/test-generators.dl`, `scripts/ci/tests/semguard.test.ts`.
- [x] **Test data:** Plain packages use `fast-check` directly. Effect packages keep `it.effect.prop` from `@effect/vitest`. Move core's seven property test files off Effect's `Schema`, and delete `arbitrary-seed.ts`. Otherwise core keeps `effect` as a test dependency after V9.
- [x] **Sequences:** Add one random-sequence test for each model that has more than one path: admission, lifecycle, management, ownership and deduplication. Delete the fixed examples that the random sequences cover.
- [x] **Models:** `lifecycle.spock` now has a running job and a draining state, so V9 is checked against "a running job survives `stop()`, and `dispose()` waits for it".
- [x] **Result:** Each sequence test fails when its matching bug is planted. The PR lists the bugs.
- [x] **Live:** The sequence tests pass with ten different seeds. Set one with `PROPERTY_SEED`.
- [x] **Perf:** Core's test suite takes 44 to 51 seconds. Trunk took 30 to 60 seconds on the same busy machine.

The mocked collection in `tests/factories/context.ts` also goes. 14 test files, about 9,600 lines, depend on it. Each port PR replaces its share with tests of the public API. `JobFactory` stays.

## V2: remove 1.x leftovers

- [x] **Files:** core `scheduler/types.ts`, `scheduler/monque.ts`, `services/types.ts`, `services/cursor-listing.ts`; `jobs/types.ts`, `services/job-query.ts`; management `surface/types.ts`, `orpc/operations.ts`, `compatibility.ts`; tsed `services/monque-service.ts`; `apps/docs/src/content/docs/core-concepts/**`; the tests that call `getJobs`.
- [x] **Change:** Delete the following:
  - The `defaultConcurrency` and `maxConcurrency` options, their warnings, and `LegacyConcurrencyOptions`.
  - The 12-byte cursor format in `cursor-listing.ts`.
  - The update that adds a missing `priority` to old jobs on every `initialize()`.
  - The fallback for a management facade without `getJobSummariesWithCursor`. The method becomes required.
  - These core exports: `applyJitter`, `calculateBackoff`, `calculateBackoffDelay`, the three `DEFAULT_...` constants, `validateJobName` and `validateUniqueKey`. `enqueue()` already rejects invalid names and keys.
- [x] **Listing jobs:** Delete `getJobs` and `GetJobsFilter`, and the Ts.ED method that wraps them. `getJobsWithCursor` replaces it. `getJobs` sorts by `nextRunAt`, returns 100 jobs by default and allows a limit of 1,000. The migration guide shows how to set the sort order and the limit on the cursor method, and how to read more pages. Fix the examples for `CursorPage` and `InvalidCursorError`. They call `listJobs`, which does not exist.
- [x] **Document:** `getNextCronDate` and `validateCronExpression` stay public. An app needs them to check a cron expression in a form and to show the next run. They have no guide today.
- [x] **One version:** The first major changeset breaks the internal peer ranges, so the packages join one version group here. Internal peers use `workspace:^`. A dry run went from `2.0.0-next.0` to `2.0.0` with correct ranges in every package.
- [x] **Consumer check:** The cases with Core 1.16.0 and Management 0.12.0 go, because 2.0 packages do not mix with 1.x. Core 1.16.0 still writes the jobs that the upgrade case reads.
- [x] **Keep:** Reading claims that 1.x wrote. 1.x and 2.0 instances can share a collection during a rolling upgrade.
- [x] **Result:** The old options are type errors, and constructing `Monque` prints no deprecation warning.
- [x] **Live:** Published `1.22.0` created the jobs and was killed during one of them. 2.0 then ran every due job once, in priority order, and recovered the stale one. It printed no warning.
- [x] **Perf:** 2.65 commands per job (2.63 to 2.67). Trunk measured 2.68 to 2.78.

Users who skip 1.18 to 1.22 have jobs without `priority`, which sort after every other job. The migration guide tells them to start `1.22.0` once first.

## L1: renewable leases by default

Today, a job that runs longer than 30 minutes can be started a second time while the first run is still active, unless the app sets `leaseDuration`.

- [x] **Files:** core `scheduler/types.ts`, `scheduler/monque.ts`, `scheduler/validate-options.ts`, `services/job-ownership.ts`, `services/lifecycle-manager.ts`; `spec/lease.spock`; ADR-0001; `GLOSSARY.md`; the core and Ts.ED READMEs; `apps/docs/src/content/docs/advanced/**`; `apps/dashboard-dev`.
- [x] **Change:** Every claim gets a lease of 5 minutes, renewed every 30 seconds. After a crash, another instance picks the job up within about 5 minutes instead of 30. Claims without a lease, written by 1.x, still expire after 30 minutes.
- [x] **Options:** `leaseDuration` is the only recovery setting left. Remove `lockTimeout`, `heartbeatInterval` and `recoverStaleJobs`. The heartbeat runs every tenth of the lease, but at least every 30 seconds. Every instance recovers abandoned jobs. Job documents keep their `heartbeatInterval` field, because the check for duplicate instance IDs and the Dashboard read it.
- [x] **Why 5 minutes:** A handler that blocks the event loop also blocks its own renewal. A short lease would hand such a job to another instance.
- [x] **Upgrade:** Schedulers from 1.15 onwards respect leases that others wrote, so a rolling upgrade works from there. Apps with jobs that run longer than 30 minutes, or with a longer `lockTimeout`, must turn on `leaseDuration` in 1.x first.
- [x] **Model:** Add expiry and recovery to `lease.spock`. It does not cover either today.
- [x] **Result:** A job that runs longer than the lease completes once, without any option.
- [x] **Late results:** A result still counts after the lease expired if nobody recovered the job. The claim ID proves that. A handler that blocks the event loop longer than the lease completes once on a single instance.
- [x] **Live:** Published 1.22.0 without leases and 2.0 shared one collection. Each was killed with `SIGKILL` during jobs. All 60 jobs completed, and no claim completed twice.
- [x] **Perf:** 2.65 commands per job (2.62 to 2.67). V2 measured 2.63 to 2.67.
- [ ] **Review:** The maintainer approves the lease length.

## V3: abort signal and the adapter contract

- [x] **Files:** core `jobs/types.ts`, `scheduler/types.ts`, `scheduler/monque.ts`, `scheduler/effects.ts`, `scheduler/runtime.ts`, `services/job-processor.ts`, `services/operation-telemetry.ts`; `.semguard/rules/scheduler-clock.dl`; tsed `monque-module.ts`; worker docs.
- [x] **Signal:** A handler becomes `(job, { signal }) => Promise<void> | void`. `dispose()` aborts the signal after the drain timeout, then waits for the handler to settle. `stop()` never aborts, because the instance can restart. Ts.ED job methods receive the same second argument: `myJob(job, { signal })`.
- [x] **Interruption:** A worker that rejects with an error named `AbortError` counts as `interrupted` in telemetry. Retries stay the same.
- [x] **Clock and random:** Add two optional settings with plain types:

  ```ts
  interface MonqueClock {
    now(): number;
    monotonicNow(): number;
    setTimer(callback: () => void, ms: number): () => void;
  }

  interface MonqueOptions {
    clock?: MonqueClock;
    random?: () => number;
  }
  ```

  Rewrite the semguard rule `scheduler-clock` so that it rejects global timers and `Date.now()` in `src`. `shared/utils/cron.ts` may still call `new Date()` for its default argument. Every timer, deadline and timestamp in core goes through `clock`, and retry jitter goes through `random`. Until V9, one internal function turns given settings into Effect services, and Effect's own clock is the default. V9 deletes that function and adds a default clock on Node.js.

- [x] **Result:** A worker that passes `signal` to `fetch` ends when the instance is disposed. A plain test can advance time without fake global timers. `monque.test.ts` and `shutdown-race.test.ts` use the `clock` option instead of replacing Effect's clock.
- [x] **Live:** In the Express consumer app, dispose while a worker waits on a slow HTTP call, with `shutdownTimeout: 500`. Pass: disposal finishes within one second, and the job is `pending` with `failCount: 1`.
- [x] **Perf:** 0.95 ms CPU per job. Trunk measured 0.96 ms (0.84 to 1.04) in the same session.
- [ ] **Review:** The maintainer approves the handler signature and the two settings.

## V4: `@monque/effect`

- [x] **Files:** new `packages/effect/**`; core `effect.ts`, `index.ts`, `package.json`, `scheduler/effect-service.ts`, `scheduler/native-failure.ts`, `scheduler/monque.ts`, `workers/types.ts`, `services/worker-admission-state.ts`, `services/job-processor.ts`; the tests, examples and docs that import `@monque/core/effect`.
- [x] **Change:** Move the Effect API to `@monque/effect`, built only on core's public methods and the V3 contract. In the same PR, delete it from core: `effects`, `Monque.scoped`, `MonqueEffect`, the `./effect` entry and native worker registration. `effect` is a peer dependency of the new package.
- [x] **Native behavior:** An Effect app never touches the plain instance. This is what each feature uses:

  | Effect app expects                        | What the adapter does                                                      |
  | ----------------------------------------- | -------------------------------------------------------------------------- |
  | `yield* MonqueEffect` with a scoped Layer | Initializes on acquire, disposes on release                                |
  | Typed errors for each operation           | Moves `native-failure.ts` here. Core errors already have a `_tag`          |
  | Services and scopes inside workers        | Captures the context at registration, and opens one scope for each attempt |
  | Interruption and finalizers               | Connects the worker's fiber to `signal`                                    |
  | `TestClock` and a custom `Random`         | Passes the Layer's `Clock` and `Random` through `clock` and `random`       |
  | Events without `monque.on`                | Adds `events`, a `Stream` of the typed event map (new)                     |
  | Spans and metrics                         | V5                                                                         |

- [x] **Setup:** The Layer's `setup` callback receives the service itself, not the plain instance. `monque.effects.register` becomes `scheduler.register`.
- [x] **Result:** Native Effect tests pass after changing only imports, `Monque.scoped`, `monque.effects` and `monque.on`.
- [x] **Live:** Run `examples/effect-host` against MongoDB, enqueue a job, open the Dashboard, and send `SIGTERM` during a running worker. Pass: the worker's finalizer runs before the database closes.
- [x] **Perf:** 1.05 ms CPU per job for an Effect worker (0.90 to 1.40). Trunk measured 1.05 ms (0.83 to 1.43) in the same session.
- [ ] **Review:** The maintainer approves the package name, its exports and the `events` stream.

The prototype proved everything in the table except the `events` stream. The adapter registers a worker like this:

```ts
monque.register(
  name,
  async (job, { signal }) => {
    const exit = await Effect.runPromiseExitWith(services)(
      Effect.scoped(Effect.suspend(() => handler(job))),
      { signal },
    );
    if (Exit.isSuccess(exit)) return;
    if (Cause.hasInterruptsOnly(exit.cause)) {
      throw new DOMException("Worker interrupted", "AbortError");
    }
    throw Cause.squash(exit.cause);
  },
  options,
);
```

Operations use `Effect.tryPromise` with `Effect.uninterruptible`, so a started MongoDB write settles before the caller sees an interruption.

## V5: one telemetry hook, two implementations

- [x] **Files:** core `opentelemetry.ts`, `services/operation-telemetry.ts`, `scheduler/types.ts`, `package.json`; `packages/effect/src/**`; telemetry tests and docs.
- [x] **Hook:** Core calls `instrumentation.start(operation, { background })`, which returns `{ run(body), end({ outcome, error, durationMs }) }`. Core guarantees that `body` runs exactly once and that a throwing observer cannot change a job's result. The hook has no OpenTelemetry or Effect types.
- [x] **Ts.ED:** It passes its configuration on to core, so `openTelemetry(...)` works there without new code. Add one test that a span created in a job method is a child of `monque.worker`.
- [x] **Dependencies:**

  | Package          | OpenTelemetry dependency                                                                                                            |
  | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
  | `@monque/core`   | `@opentelemetry/api` as an optional peer, `>=1.9.0 <2`. The app chooses its SDK version.                                            |
  | `@monque/effect` | none. It uses Effect's own `Tracer` and `Metric`. The app adds an exporter, usually `@effect/opentelemetry` 4.2, which needs SDK 3. |

- [x] **Core:** `openTelemetry({ tracerProvider, meterProvider })` implements the hook. Remove the `@effect/opentelemetry`, `resources` and `sdk-metrics` peers and the `metricProducer`.
- [x] **Effect:** The Layer reads `Tracer` and the metric registry from its context, so there is no telemetry option to pass. Update `examples/effect-host` and the docs to show the `@effect/opentelemetry` Layer. An `AsyncLocalStorage` inside the adapter carries the parent span between core and a worker's fiber. Until then, a worker keeps the span that was active when it was registered.
- [x] **SDK 2:** Set the `effect` peer to `~4.2.1` in the Effect packages and drop `@effect/opentelemetry` 4.1 from the docs. SDK 2 users stay on 1.x, or use the plain core.
- [x] **Result:** Plain users get traces and metrics without any `@effect/*` package. The `effect` package itself leaves core in V9. Effect users get them from the exporter they already have.
- [x] **Live:** Run a plain app and an Effect app with an OTLP collector. Pass for both: the request is the parent of `monque.intake.enqueue`, a span created inside the worker is a child of `monque.worker`, and `monque.operations` counts match the jobs.
- [x] **Perf:** 0.81 ms CPU per job with telemetry off (0.67 to 1.05). V4 measured 0.97 ms (0.84 to 1.36) in the same session. With `openTelemetry` and an exporter that drops its spans, it measured 1.00 ms.
- [ ] **Review:** The maintainer approves the hook and the `openTelemetry` options.

## How V6 to V9 port the code

`@monque/core@1.16.1` was complete, plain TypeScript. Start each port from its files instead of translating the Effect code:

1. Restore the module from 1.16.1.
2. Run today's tests and add back what came later.
3. Remove the matching Effect module and its bridge.

We ran today's lifecycle and integration tests against the unchanged 1.16.1 source. 432 of 534 passed. All 534 pass on trunk. Two more files, for telemetry and Effect internals, could not load. This is what the other 102 need:

| Missing in 1.16.1                                                                                                                  | Tests | PR         |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----- | ---------- |
| Job priorities and `setJobPriority`                                                                                                | 36    | V6, V7     |
| `dispose()`                                                                                                                        | 26    | V9         |
| Effect API                                                                                                                         | 8     | done in V4 |
| One shutdown budget for change stream and drain, and safe restarts inside a listener                                               | 9     | V9         |
| Closing cursors when a query fails                                                                                                 | 8     | V6         |
| Other, such as blank cron, invalid dates, batch errors and original error causes. Concurrency and pagination (3) still need a look | 15    | V6 to V9   |

Intervals, durations and cache expiry must keep using monotonic time, which 1.17 introduced.

## V6: plain queries and job management

- [x] **Files:** core `services/job-query.ts`, `cursor-listing.ts`, `query-cache.ts`, `job-queries.ts`, `read-job-cursor.ts`, `job-manager.ts`, `scheduler/helpers.ts`, and their wiring in `runtime.ts` and `monque.ts`.
- [x] **Change:** Restore these modules from 1.16.1 and add priorities, `setJobPriority`, cursor cleanup and the later error causes. Remaining Effect modules call them through the existing `fromPromise`. That bridge is temporary and V9 deletes it.
- [x] **Result:** Public behavior is the same.
- [x] **Live:** In `dashboard-dev` with 10,000 jobs, page forward and back, filter, then cancel, retry and delete in bulk. Pass: counts and pages match trunk.
- [x] **Perf:** Jobs page p50 with 100,000 jobs: 3.7 ms. Trunk measured 3.4 ms (2.8 to 4.4). Both builds in one process: 0.68 ms against 0.70 ms for the listing itself.

## V7: plain intake and ownership

- [x] **Files:** core `services/job-intake.ts`, `job-ownership.ts`, `job-persistence-error.ts`, `shared/utils/job-priority.ts`, `job-run-at.ts`, and their wiring.
- [x] **Change:** Restore `job-intake.ts` and `job-lifecycle.ts` from 1.16.1 and add priorities, date and cron validation, and the batch error details. Time and jitter come from `clock` and `random`.
- [x] **Result:** Claims, unique keys, transactions and retry delays behave the same.
- [x] **Live:** Three processes share 1,000 jobs, and one is killed with `SIGKILL`. Pass: every job completes, and no claim completes twice.
- [x] **Perf:** CPU and commands per job. Median of five alternating runs: 0.85 ms and 2.74 commands. V5 measured 0.99 ms (0.80 to 1.23) and 2.76 commands, trunk 1.25 ms and 2.79 commands.

## V8: plain wakeups and maintenance

- [x] **Files:** core `services/job-discovery.ts`, `pending-notification-router.ts`, `change-stream-handler.ts`, `lifecycle-manager.ts`, and their wiring.
- [x] **Change:** Restore these modules from 1.16.1, with `clock.setTimer` instead of the global timers. Add the 1.17 to 1.20 fixes: monotonic intervals, no overlapping retention runs, and closing a cursor when setup fails.
- [x] **Result:** Polling, change streams, heartbeats and retention behave the same.
- [x] **Live:** Restart MongoDB while jobs arrive. Pass: the change stream reconnects, polling covers the gap, and the process exits without open handles after `dispose()`.
- [x] **Perf:** 63 commands in an idle minute, trunk 61. The two extra ones are the check for expired claims after each heartbeat, which L1 added.

## V9: plain execution and lifecycle

1.16.1 already coordinated restarts, draining and shutdown in plain TypeScript, with a run counter and one drain check for each `stop()`. This PR brings that back and adds what came later.

- [x] **Files:** core `services/job-processor.ts`, `job-execution.ts`, `worker-admission-state.ts`, `worker-admission.ts`, `scheduler/runtime.ts`, `effects.ts`, `validate-options.ts`, `monque.ts`, `package.json`; `tests/factories/context.ts`.
- [x] **Change:** Restore the lifecycle from 1.16.1. Add three things:
  - `dispose()`: it closes admission at once, waits for started writes and workers, and returns the same promise on every call.
  - One time budget for closing the change stream and draining jobs.
  - A check after each listener call in `start()`, because a listener can stop or restart the instance.
- [x] **Delete:** `runtime.ts`, `effects.ts`, `job-execution.ts`, the temporary bridges from V3 and V6, and the `effect` dependency.
- [x] **Tests:** The assertions in `monque.test.ts` and `shutdown-race.test.ts` must pass without edits. Both files replace Effect's clock today. V3 moves them to the `clock` option.
- [x] **Result:** `grep -r "effect/" packages/core/src` finds nothing.
- [x] **Live:** Run start, stop, start and dispose in a loop for ten minutes under load, with two instances. Pass: no lost or doubled jobs, and no open handles at the end. Result: about 55,000 jobs with a lease of 5 minutes and as many with 3 seconds. None ran twice.
- [x] **Perf:** An installation takes 14.1 MB (102 MB before), an import 8.4 ms, and the heap 1.6 MB (12.4 MB before). Median CPU per job is 0.69 ms, trunk 0.93 ms, in seven alternating runs.
- [ ] **Review:** The maintainer reviews the lifecycle code.

## V10: plain management

- [x] **Files:** `packages/management/**`, `packages/management-effect/**`, and the consumer tests in `packages/verification`.
- [x] **Change:** Rewrite operations, policy and router as async code with standard oRPC handlers. Delete `native.ts`, `effects.ts`, `compatibility.ts` and every `createNative...` export. Drop `effect` and `@orpc/effect`. `management-effect` wraps `createManagementSurface` and runs the Effect hooks in the request's own context.
- [x] **Exports:** Export the API schemas only from `@monque/management/contract`. Today `@monque/management` exports them too.
- [x] **Security rule:** An Effect defect becomes an opaque internal error. The first prototype returned a defect's message to the client with status 403. The existing test "keeps defects internal" caught it and must stay.
- [x] **oRPC:** It is pinned to a `2.0.0-beta` release. Mark the exports that expose oRPC types as unstable, unless oRPC is stable by then.
- [x] **Result:** HTTP and RPC responses and the generated OpenAPI document match trunk. I compared 3,781 results: nine permission setups on both hosts. They differ only where V2 and L1 changed something: the text for an invalid cursor, the order of errors for selected jobs, and the description of `leaseExpiresAt`.
- [x] **Live:** Mount the Express and Effect hosts. Run each Dashboard action as an allowed and as a denied user. Pass: status codes and bodies match trunk.
- [x] **Perf:** The Express stack takes 31 MB, trunk 120 MB.
- [ ] **Review:** The maintainer approves the removed exports. A custom Effect scheduler that needs services per request is no longer supported.

## V11: lint review of untouched packages

- [x] **Files:** `packages/dashboard`, `dashboard-express`, `management-express`, `dashboard-effect`, `tsed` (without the lines V3 changes), `apps/dashboard-dev`, `scripts`.
- [x] **Change:** Apply the lint box to each package, with one commit per package. Replace the public type aliases that exist only for 1.x assignability with interfaces.
- [x] **Ts.ED exports:** Remove `collectJobMetadata`, `getJobToken`, `buildJobName`, `resolveDatabase`, `validateDatabaseConfig` and `InjectorFn`.
- [x] **Adapter names:** Use one pattern, `create<Package><Host>...`, for example `createDashboardEffectLayer` instead of `dashboardEffectLayer`.
- [x] **Result:** The PR lists every remaining suppression with its reason.
- [x] **Live:** Run the Dashboard end-to-end tests and the Ts.ED consumer app. Pass: both succeed.
- [x] **Perf:** Dashboard asset size. Fail: larger than trunk by more than 1 KB.

## C1 and C2: cleanup

The ports kept behavior first. These two PRs improve the code that they left behind, without a change that users notice.

- [x] **Files:** C1: `packages/core`, `packages/effect`, `spec`. C2: every other package, `apps`, `examples` and the READMEs.
- [x] **Slop:** Remove comments that repeat the code, describe a change or defend a decision. Remove guards for values that cannot occur, casts, and nested code that an early return makes flat.
- [x] **Modules:** Give each module a small interface that hides its work. Merge modules that only pass calls through. Remove options and return values that no caller uses.
- [x] **Tests:** Delete tests that repeat others, test a mock or test the type system. Combine cases that differ only in their data. Test through the public API where that is as clear. Before deleting a test, break the code it covers and confirm that a remaining test fails.
- [x] **Properties:** Replace groups of examples with one fast-check property where a rule holds for all inputs, such as cursors, backoff, selectors, date limits and mappers.
- [x] **Models:** Add a Spock model and a random-sequence test where the order of calls matters and none exists yet, for example wakeups and change stream reconnects.
- [x] **Rules:** Add a semguard rule for each boundary that the ports created, for example that only `job-ownership.ts` writes claims.
- [x] **Texts:** READMEs, docs, JSDoc and errors are short, in plain English, and say what the reader must do.
- [x] **Live:** The two-instance restart loop of V9 and the request comparison of V10 give the same results as before. Result: about 52,000 jobs with a lease of 5 minutes and as many with 3 seconds, none twice, and 3,781 equal responses.
- [x] **Perf:** CPU per job is 0.73 ms, 0.72 ms before. Core's `index.mjs` is 118 KB, 144 KB before.

## V12: dependency rule and final lint configuration

- [x] **Files:** `vite.config.ts`, `scripts/ci/**`, `.github/workflows/ci.yml`, package `vite.config.ts` files, `AGENTS.md`, `knip.json`.
- [x] **Change:** Add a CI check that fails when a package without `effect` in its name has `effect` or an `@effect/*` package in any dependency field, or in its installed tree. Add a semguard rule that rejects `effect` imports there, and delete `core-effect-runtime`. Turn on semguard's `structure`, `spock` and `typescript` packs. Apply the Effect lint preset only to the Effect packages, and turn `any-unknown-in-error-context` on there. Delete overrides for files that no longer exist. Delete `scripts/lint-audit.mts` and its `lint:audit` task.
- [x] **Semguard packs:** Fix the 13 circular imports that `structure` reports. Turn off its rules about folder width, type size and file names. Leave the `anti-slop` pack off, because the linter already runs those rules.
- [x] **Result:** The rule protects itself, and `AGENTS.md` describes the new layout.
- [x] **Live:** Add `effect` to `@monque/core` on a scratch branch. Pass: CI fails and names the package.
- [x] **Perf:** Lint duration. Median of three alternating runs on the same machine: 6.7 s, trunk 8.5 s.

## V13: `2.0.0-next.0`

- [x] **Files:** `.changeset/**`, `.github/workflows/publish.yml`, the migration guide, package READMEs, `apps/docs`.
- [x] **Change:**
  - Add `@monque/effect` to the packages that the consumer check installs, and run `changeset pre enter next`.
  - Skip the docs deployment for prereleases. Today it runs after every publish, so `next` would replace the 1.x docs.
  - Install `mongodb@7` in every install command. Today most of them install the latest major version, which the peer range does not allow.
  - Write one migration guide with a before and after example for each breaking change.
  - List these lease changes in the guide: every instance looks for expired claims after each heartbeat, also while idle, and records a `recovery` span each time. A handler that outlives `shutdownTimeout` can be repeated after 5 minutes instead of 30. A crashed instance ID is free again after a fifth of the lease, at most 60 seconds.
- [ ] **Maintainer step:** Set up npm publishing for the new `@monque/effect` package.
- [ ] **Result:** Nine packages at `2.0.0-next.0` on the `next` tag. `latest` still points to 1.x.
- [ ] **Live:** Install from npm in four empty projects: plain core, Express with Dashboard, Ts.ED, and Effect. Follow the migration guide from a 1.22 app. Pass: each processes a job, and only the Effect project contains `effect`.
- [ ] **Perf:** All targets in the table hold for the published packages.
- [ ] **Review:** The maintainer merges the release PR.

`2.0.0` follows after `next` has run in a real application. Leave prerelease mode with `changeset pre exit`, remove `@next` from the install commands of the upgrade guide, and remove the note about 1.22 from the root README.

## Not proven yet

- `dispose()` in plain TypeScript. It did not exist in 1.16.1.
- The telemetry hook inside the real core. The prototype used a small stand-in for core.
- Running plain and Effect code side by side with that hook, between V5 and V9.
- The `events` stream.

## After 2.0

- Delete `benchmark:footprint` and `benchmark:cpu` after the final check of the published 2.0 packages.
- `monque.use(...)`, a hook around every worker, for logging context, error reporting or a tenant context. It breaks nothing, so it can come in 2.1. The `(job, { signal })` signature leaves room for it.
- A public test helper with a manual clock, so apps can test their own workers. V3 creates the parts.

## Not in this plan

- A plugin system. Priorities, retention, cron and leases share one atomic claim query and its indexes. A missing or badly ordered plugin could run a job twice.
- `monque.jobs.cancel(...)` and similar groups. They would change every call in every app and add nothing.

- CommonJS output stays. It is half of core's 1.4 MB build, but dropping it would break TypeScript projects that use older module resolution.
- The MongoDB driver range, the Node.js version and the stored job format stay the same.
