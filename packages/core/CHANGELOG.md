# @monque/core

## 2.0.0-next.1

### Major Changes

- [#813](https://github.com/ueberBrot/monque/pull/813) [`0aa5ff5`](https://github.com/ueberBrot/monque/commit/0aa5ff5f629e4082c2bd95ab8daf6bd5afb1a507) - The scheduler throws a `MonqueError` for an option of 1.x that no longer exists, for example `lockTimeout`, and `register()` and `@Job` throw a `WorkerRegistrationError` for `maxRetries`. The error says what to do. `@Cron` also rejects `session`. `MonqueScheduler.make()` of `@monque/effect` also fails for `instrumentation`. `2.0.0-next.0` ignored these options without a warning, so a job with `maxRetries: 1` ran up to ten times.

## 2.0.0-next.0

### Major Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Define a job once with `defineJob()`. A definition connects the name of a job with the type or the schema of its payload. Every method that takes a job name also takes a definition, and TypeScript then checks the payload.

  - A schema now belongs in `defineJob()`. If you still pass the option `schema` to `register()` or `@Job`, the registration throws a `WorkerRegistrationError`. `WorkerOptions` no longer has a type parameter.
  - With `@monque/tsed`, the name in a definition is the full name, so include the namespace of the controller.
  - In `enqueueMany()`, a job has the field `job` instead of `name`. Its value is a definition or a name.
  - `EnqueueJob<Payload>` is now `EnqueueJob<string, Payload>`.
  - The new function `isJobOf(job, definition)` of `@monque/core` tells TypeScript the payload of a job, for example in an event listener.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - A listener that throws no longer makes a scheduler method reject. The other listeners still run, and a `scheduler:error` event reports the error, also if the promise of an async listener rejects.

  - The event `job:error` is now `scheduler:error`. It reports errors of the scheduler. Failed jobs still emit `job:fail`.
  - Listen to `scheduler:error`. Without a listener for it, the error of another listener becomes an uncaught exception, and you do not see other errors of the scheduler.
  - A disposed scheduler throws a `SchedulerStateError` instead of a `ConnectionError`. A scheduler with the `schedulerInstanceId` of another active scheduler does the same.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Jobs start sooner, and each write costs less.

  - `initialize()` creates three fewer indexes: `name_1_status_1`, `lastHeartbeat_1_status_1` and `status_1_lockedAt_1_lastHeartbeat_1`. Existing collections keep them until you drop them.
  - The scheduler no longer waits 100 to 200 milliseconds before it claims new jobs. It runs several claims at the same time, and one update can claim many jobs.
  - Workers that share `instanceConcurrency` divide its free slots. A claimed job runs with the worker that is registered when it starts.
  - `job:complete` and `job:fail` no longer read the payload from MongoDB again. Their `job.data` is the stored payload that the scheduler claimed. For a job without a schema, your handler gets the same object, so the events show its changes.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Every running job now has a lease of 5 minutes that the scheduler renews. A job can run longer than 30 minutes without a second start. The job of a crashed instance runs again after about 5 minutes instead of 30.

  - Upgrade to 1.22 first. When no process runs a version below 1.18 anymore, start 1.22 once more. It adds a priority to old jobs. 2.0 no longer does this, so jobs without a priority run after all others.
  - Do you have jobs that run longer than 30 minutes, or a longer `lockTimeout`? Then set `leaseDuration: 300_000` on every 1.x scheduler that has no `leaseDuration`, and remove `heartbeatInterval`. Wait until the jobs that started before this change are finished. Otherwise 2.0 can start them a second time.
  - If your handlers block the event loop for more than 5 minutes, use a longer `leaseDuration`.
  - A job that still runs after `shutdownTimeout` keeps its lease until its handler ends. Before, another scheduler could run the same job at the same time.
  - The result of a job counts even if its lease expired, as long as no scheduler recovered the job.
  - If handlers block the event loop for longer than the lease, a single scheduler no longer runs their jobs twice.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - The scheduler now rejects values that MongoDB cannot process.

  - `new Monque(db)` throws a `MonqueError` if the write concern of the database is `w: 0`. Workers never ran jobs with it. This also applies to processes that only enqueue jobs. Pass the database with another write concern.
  - A payload can have at most 16,711,680 bytes, and `maxPayloadSize` does not accept more. Before, MongoDB had no room for the claim of a larger job, so the job never ran and blocked the later jobs of its name.
  - `failReason` keeps the first 10,000 characters of an error message. Before, MongoDB could reject the document of a job with a very long message, and the job ran again without end. The event `job:fail` still has the complete error.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `listJobs()` replaces `getJobs()` and `GetJobsFilter`. It returns pages with a cursor instead of `skip`. It sorts by ID unless you pass `sort`, and a page has 50 jobs by default. If the filter has a definition, TypeScript knows the payload of the jobs.

  - A filter with an unknown key, or a filter that is not a plain object, now throws an `InvalidJobQueryError`. Before, the unknown key was ignored, so the filter could match every job. An unknown option, sort or `direction` throws the same error. Before, an application that passed on a sort from a request could reveal the order of payload values.
  - Bulk methods also throw it for a key without a value, such as `{ name: undefined }`.
  - `cancelJobs()`, `retryJobs()`, `deleteJobs()` and `listJobs()` with a `name` select only jobs with exactly this name, also in a collection that ignores case.
  - 1.x and 2.0 can reject each other's cursors with an `InvalidCursorError`. In that case, load the first page again.
  - You can pass on the `cursor` of any page. An empty page has the cursor `null`, and the next call then starts at the first page, or at the last page if it reads backward.
  - Jobs without a valid date no longer stop a listing or disappear from it.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `schedule()` takes the cron expression and the `uniqueKey` in its options, for example `schedule("report", {}, { cron: "0 9 * * *", uniqueKey: "report" })`. Both are required.

  - If a pending or processing recurring job has the same name and `uniqueKey`, `schedule()` changes its cron expression, timezone and payload, and its priority if you pass one. Before, it returned the job without a change. Do not change a cron expression or a timezone while 1.x processes still run.
  - Recurring jobs that 1.x stored without a `uniqueKey` continue to run next to the new ones. The upgrade guide shows how you delete them.
  - If such a job runs only once, `schedule()` throws a `JobStateError`.
  - A cron expression must have five fields or be a name such as `@daily`. In `schedule()`, `getNextCronDate()` and `validateCronExpression()`, all others throw an `InvalidCronError`, for example an expression with a missing field, `@secondly`, or an expression with `H`. Before, `9 * * 1` ran every minute for an hour. Stored jobs with such an expression continue to run.
  - In autumn, a daily job runs only once on the day of the clock change. Only a job that runs in all 24 hours also runs in the repeated hour. In spring, a job around midnight no longer skips a day.
  - `isRecurringJob()` returns false for a job with an empty `repeatInterval`, because the scheduler never repeats it.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Constants, types and helpers that you do not need anymore are gone.

  - `Job` is the only type of a stored job. It always has an `_id` and a `priority`. It replaces `PersistedJob` and `isPersistedJob()`.
  - `JobStatus` is also the type of a status and replaces `JobStatusType`.
  - Pass strings such as `"backward"`, `"createdAt"` and `"desc"` instead of the constants `CursorDirection`, `JobCursorSortField` and `JobCursorSortDirection`.
  - Use `JobCursorSort["by"]` and `JobCursorSort["direction"]` instead of the types `JobCursorSortFieldType` and `JobCursorSortDirectionType`.
  - Compare the status, for example `job.status === JobStatus.FAILED`, instead of calling `isPendingJob()`, `isProcessingJob()`, `isCompletedJob()`, `isFailedJob()` or `isCancelledJob()`.
  - The scheduler applies the retry delays itself, so `calculateBackoff`, `calculateBackoffDelay`, `applyJitter`, `DEFAULT_BASE_INTERVAL`, `DEFAULT_MAX_BACKOFF_DELAY` and `DEFAULT_JITTER_FACTOR` are gone.
  - `enqueue()` rejects invalid names and keys, so `validateJobName` and `validateUniqueKey` are gone.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Methods and fields have clearer names.

  - `getJobsWithCursor()` is now `listJobs()`, and `getJobSummariesWithCursor()` is now `listJobSummaries()`.
  - `isHealthy()` is now `isRunning()`. It tells whether the scheduler is started and does not ask MongoDB.
  - `now()` and `NowOptions` are gone. `enqueue()` without `runAt` does the same.
  - Bulk methods select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`.
  - `avgProcessingDurationMs` in the job counts is now `avgTimeToCompletionMs`, because it includes the time that a job waits.
  - In `getQueueViewSummaries()`, `worker.maxRetries` is now `worker.maxAttempts`. Each worker always has `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay`.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - All Monque packages now have the same version, so upgrade them together. The [upgrade guide](https://ueberBrot.github.io/monque/getting-started/upgrade-to-2/) describes each step.

  - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.
  - `import` and `require()` now load the same copy of each package in Node.js. Before, an application that used both had two copies. An `instanceof` check then failed for an error of the other copy, and a job that failed with its `NonRetryableError` ran again.
  - The exports of a module that you load with `require()` are read-only, so a test cannot replace them.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Some options have new names, and others are gone. 2.0 ignores the old names without a warning, so search your code for them.

  - `workerConcurrency` and `defaultConcurrency` are now `defaultWorkerConcurrency`.
  - `maxConcurrency` is now `instanceConcurrency`.
  - `maxRetries` is now `maxAttempts`, because it always counted the first attempt too. Keep your value, but replace `0` with `1`.
  - `leaseDuration` replaces `lockTimeout`. It accepts 10 to 2,147,483,647 milliseconds, and the default is 5 minutes. A job can run longer than this.
  - `statsCacheTtlMs` is now `statsCacheTtl`.
  - `heartbeatInterval` is gone. The heartbeat runs after every tenth of `leaseDuration`, but at least every 30 seconds.
  - `recoverStaleJobs` is gone. Every instance recovers the jobs of a crashed instance.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `start()` returns a promise, so await it. `start()` and the first method that uses the database initialize the scheduler, so you can remove `initialize()`. Call it only before you add the first job in a transaction, because a transaction cannot create indexes.

  - Handlers receive `{ signal }` as a second argument. `dispose()` aborts it when a job outlasts `shutdownTimeout`. `stop()` does not abort it. If a handler already has an optional second parameter, remove it. If your code calls a `JobHandler` itself, pass a signal as well.
  - `stop()` and `dispose()` wait for claims that are still on their way to MongoDB. A job whose handler did not start goes back to `pending` and uses no attempt. Before, it could stay in `processing` until its lease expired.
  - `stop()` also waits for a running initialization, for at most `shutdownTimeout`.
  - A second `stop()` waits for the running jobs like the first one. Before, it returned at once, so code that then closed the MongoDB client could lose the result of a job.
  - `dispose()` starts no more jobs, also if a subclass overrides `stop()` and waits in it.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `openTelemetry()` takes `{ tracerProvider, meterProvider }`, uses the global providers by default, and only needs `@opentelemetry/api`. Remove `@effect/opentelemetry`, the `metrics` option and `metricProducer`.

  - Metrics go directly to your meter provider. Their scope is `@monque/core` for all schedulers.
  - The `instrumentation` option is a plain hook without Effect types: `start(operation, { background })`. You can connect it to any tracing or metrics library.
  - The scheduler starts its own traces when it dispatches and recovers jobs. Before, they joined the trace of the request that started the scheduler.
  - A worker that rejects with an `AbortError` appears as `interrupted` instead of `failure`. The scheduler retries the job as before.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `@monque/core` is plain TypeScript and no longer installs `effect`. The Effect API is now in the new package `@monque/effect`.

  - `@monque/core/effect`, `MonqueEffect` and `monque.effects` are gone.
  - Use `MonqueScheduler.make()` instead of `Monque.scoped()`, and `MonqueSchedulerOptions` instead of `MonqueOptions`. Remove the `instrumentation` option.
  - Call the operations on the scheduler that `make()` returns, also in the `setup` callback of `MonqueScheduler.layer()`. They are Effects, so run them with `yield*`, for example `yield* scheduler.start`. Without it, they do nothing.
  - Return an Effect from each worker instead of a promise.

### Minor Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Handlers need no wrapper, and tests can control the time and the retry delays.

  - A handler can return a promise with any value, so `(job) => mailer.send(job.data)` needs no wrapper.
  - Set the new option `clock` to control timers and dates in tests. Set `random` to get the same retry delays on every run.

- [#802](https://github.com/ueberBrot/monque/pull/802) [`329df09`](https://github.com/ueberBrot/monque/commit/329df09dec1ad36c1a00153d3d8f4cfab8eff1ac) - Change a job only if it still has the status that you expect. `deleteJob(id, { status })` and `retryJob(id, { status })` throw a `JobStateError` if the status is different.

  `cancelJob()`, `retryJob()`, `rescheduleJob()`, `setJobPriority()` and `deleteJob()` also accept the `ObjectId` of a job, for example `job._id`.

### Patch Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Fix problems with failovers, outages and stored jobs.

  - If MongoDB is not available when a handler succeeds, the scheduler tries to store the result again for up to `leaseDuration`. If only the write fails, it sends the result a second time. Before, the job counted as failed or ran again. If a result was stored but the response got lost, the event `job:complete` or `job:fail` still follows.
  - If MongoDB ends the Change Stream, for example at a failover, the scheduler opens another one. Before, it found jobs of other processes only with the safety poll.
  - If the unique key of a job is in use, `retryJob()` throws a `JobStateError`. `retryJobs()` retries all other jobs and reports this job in `errors`.
  - Conflicts of unique keys also work if the connection comes from another copy of the `mongodb` package, for example that of Mongoose.
  - The check for another scheduler with the same `schedulerInstanceId` always reads from the primary. Before, a secondary with old data could hide a running scheduler.
  - A stored job with an invalid `nextRunAt` no longer makes the scheduler query MongoDB ten times a second.
  - The average time to completion is never negative, also if the clocks of two servers differ.
  - Changes to the `jobRetention` object after you created the scheduler have no effect. Before, the scheduler used them without a check.
  - The stack of a Monque error starts at the line that creates the error.

## 1.22.0

### Minor Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Core now supports OpenTelemetry SDK 3 with `@effect/opentelemetry` 4.2.1. To keep SDK 2, use [`@effect/opentelemetry` 4.1.x](https://ueberBrot.github.io/monque/integrations/opentelemetry/).

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Update runtime dependencies.

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Each Effect operation now lists the errors it can return. Use `Effect.catchTag` to handle `InvalidCronError` from `schedule` or keep your existing `instanceof` checks.

### Patch Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - If Monque rejects a cron expression, timezone, cursor or priority, read `cause` to see the original error. MongoDB aggregation timeouts also expose the original error through `cause`.

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - A zero retry interval now stays at zero even after 1,024 failures.

## 1.21.0

### Minor Changes

- [#684](https://github.com/ueberBrot/monque/pull/684) [`1057e7a`](https://github.com/ueberBrot/monque/commit/1057e7a3451852ace768ec1fc40ceb61bb2e6ee0) - Update runtime dependencies while preserving existing minimum supported versions. Allow compatible Effect 4 releases instead of requiring an exact patch version.

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Add typed Worker setup to `MonqueEffect.layer(db, options, setup)`. Setup services and resources survive through scheduler disposal and Worker finalizers. Failed setup disposes the scheduler.

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Expose native Effect integration through `@monque/core/effect` for ESM, CommonJS and TypeScript consumers. Existing root imports remain supported.

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Support native Effect Workers with captured application services, per-attempt resource scopes, and the existing retry and Claim fencing rules. Terminal disposal interrupts native Workers that outlive the drain timeout and waits for their finalizers.

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Export cumulative operation counts and duration histograms through the optional OpenTelemetry integration. Host readers retain ownership, and each Scheduler Instance registers and disposes its own measurements.

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Add optional OpenTelemetry tracing through `@monque/core/opentelemetry` with the application's provider. Spans inherit the active parent. Ordinary Workers expose tracing context. Telemetry marks failed attempts as failures, including when retry scheduling succeeds. See the OpenTelemetry guide for ownership and setup.

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Add `MonqueEffect.layer` and `Monque.scoped` for scoped initialization, native operations and terminal cleanup with a borrowed MongoDB connection. Disposal uses the caller's Effect clock and completes after interrupted admission. See the Effect guide for lifecycle and interruption behavior.

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Add `Monque.dispose()` for final cleanup, including producer-only instances and concurrent shutdown calls. Disposal keeps the application's MongoDB connection open and waits for owned work; use `stop()` when processing needs to restart.

### Patch Changes

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Preserve the original database error in ConnectionError.cause when Scheduler Instance initialization fails, including native Effect Layer acquisition.

## 1.20.2

### Patch Changes

- [#668](https://github.com/ueberBrot/monque/pull/668) [`295f8a2`](https://github.com/ueberBrot/monque/commit/295f8a2061298a198a070b03137d472c2820c406) - Support MongoDB Node.js drivers `^6.22.0 || ^7.8.0`. These minimum versions include the connection-pool timeout security fix.

## 1.20.1

### Patch Changes

- [#656](https://github.com/ueberBrot/monque/pull/656) [`5cfa222`](https://github.com/ueberBrot/monque/commit/5cfa2226c1cb7ace9903e42189e6c28676d7194b) - Reject empty or whitespace-only cron expressions consistently in validation helpers and scheduling, instead of allowing empty schedules to run once and stop recurring.

- [#655](https://github.com/ueberBrot/monque/pull/655) [`cab64b0`](https://github.com/ueberBrot/monque/commit/cab64b01adfe00b153c6fab9ab7cc67cb75e2ce3) - Reject invalid `runAt` Dates before enqueueing or rescheduling Jobs. Batch enqueueing validates every scheduled time before writing, preventing malformed Dates from being stored as immediately due Jobs.

## 1.20.0

### Minor Changes

- [#639](https://github.com/ueberBrot/monque/pull/639) [`6079d77`](https://github.com/ueberBrot/monque/commit/6079d77eefee84e25f06d9a2de4e00a24720c4e3) - Update runtime dependencies.

### Patch Changes

- [#639](https://github.com/ueberBrot/monque/pull/639) [`6079d77`](https://github.com/ueberBrot/monque/commit/6079d77eefee84e25f06d9a2de4e00a24720c4e3) - Share the shutdown timeout between change-stream cleanup and active Job draining, so a pending MongoDB cursor close cannot indefinitely delay `stop()`.

- [#639](https://github.com/ueberBrot/monque/pull/639) [`6079d77`](https://github.com/ueberBrot/monque/commit/6079d77eefee84e25f06d9a2de4e00a24720c4e3) - Fence new Job execution before capturing the shutdown drain, releasing late Claims instead of starting Workers outside the snapshot. Preserve a restarted run's notifications and change stream while an earlier stop finishes.

- [#639](https://github.com/ueberBrot/monque/pull/639) [`6079d77`](https://github.com/ueberBrot/monque/commit/6079d77eefee84e25f06d9a2de4e00a24720c4e3) - Preserve unrelated unique-index failures in `enqueueMany()` instead of counting them as deduplicated Jobs. Native error details, original operation indices and successful partial writes remain available.

- [#639](https://github.com/ueberBrot/monque/pull/639) [`6079d77`](https://github.com/ueberBrot/monque/commit/6079d77eefee84e25f06d9a2de4e00a24720c4e3) - Prevent obsolete startup work from installing processing resources after an event listener synchronously stops or restarts Monque.

## 1.19.0

### Minor Changes

- [#610](https://github.com/ueberBrot/monque/pull/610) [`d437929`](https://github.com/ueberBrot/monque/commit/d4379297baf08da0e5e81158e23ecd50cbc6d93b) - Update cron-parser to 5.10.2, which rejects cron expressions longer than 1,024 characters before expanding their fields.

### Patch Changes

- [#611](https://github.com/ueberBrot/monque/pull/611) [`a13c140`](https://github.com/ueberBrot/monque/commit/a13c1401d8996098879c0daafbc046e543d9be7c) - Update Effect to 4.0.6 to pick up fixes for retained callback state and fiber resource cleanup.

## 1.18.0

### Minor Changes

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Add `setJobPriority(id, priority)` to promote or demote pending Jobs without changing their schedule. Changes persist across recurring runs and are rejected after a Job is claimed.

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Add signed `priority` values to `enqueue()`, `now()`, `enqueueMany()`, and `schedule()`; higher values run first among due Jobs with the same Job Name, with `0` as the default. Follow the [upgrade requirements](https://ueberbrot.github.io/monque/advanced/production-checklist/#10-ensure-index-permissions) for shared collections and indexes.

## 1.17.0

### Minor Changes

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Migrate MongoDB operations and scheduler coordination to the Effect v4 runtime while preserving the public synchronous and Promise APIs.

### Patch Changes

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Close change-stream cursors when setup fails, including when a connected listener throws. Stop notifications from failed cursors while preserving replacement cursors opened by callbacks.

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Expire cached query results using elapsed monotonic time so system clock corrections cannot prolong stale results or cause premature expiration.

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Measure job duration with a monotonic clock so system clock corrections cannot produce negative or inflated durations.

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Keep heartbeat and retention intervals stable through system-clock changes so clock corrections cannot delay lease renewal.

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Keep fallback and safety polling intervals stable when the system clock changes.

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Prevent overlapping retention cleanup batches, including across scheduler restarts and partial deletion failures.

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Simplify internal concurrent result collection while preserving early failures and continued execution of already-started operations.

## 1.16.1

### Patch Changes

- [#585](https://github.com/ueberBrot/monque/pull/585) [`d3ce835`](https://github.com/ueberBrot/monque/commit/d3ce835dec68d0ad7b99bc0529119932a086f100) - Share concurrent scheduler initialization so started timers and change streams remain owned and are released during shutdown. Failed initialization can still be retried.

- [#585](https://github.com/ueberBrot/monque/pull/585) [`d3ce835`](https://github.com/ueberBrot/monque/commit/d3ce835dec68d0ad7b99bc0529119932a086f100) - Keep restarted scheduler streams and heartbeat timers active when an earlier shutdown finishes. Each shutdown waits for the jobs that were already running when it began.

- [#585](https://github.com/ueberBrot/monque/pull/585) [`d3ce835`](https://github.com/ueberBrot/monque/commit/d3ce835dec68d0ad7b99bc0529119932a086f100) - Keep replacement change streams active when a change stream error listener synchronously restarts the scheduler.

## 1.16.0

### Minor Changes

- [#572](https://github.com/ueberBrot/monque/pull/572) [`d9c9642`](https://github.com/ueberBrot/monque/commit/d9c96422dafe290c1f50d345d9f006a71425c371) - Update mongodb from ^7.6.0 to ^7.7.0.

### Patch Changes

- [#567](https://github.com/ueberBrot/monque/pull/567) [`4f066c2`](https://github.com/ueberBrot/monque/commit/4f066c234d95a32890d232c1232b71ba67de340d) - Bound future wakeup memory during repeated rescheduling while preserving nearby scheduled runs and polling for later jobs.

- [#582](https://github.com/ueberBrot/monque/pull/582) [`fc42ec1`](https://github.com/ueberBrot/monque/commit/fc42ec11703cbaebb5c5b10f80879d9415abd5e5) - Run future jobs on time when stored and registered job names match under MongoDB collection collation, including jobs enqueued after startup.

- [#575](https://github.com/ueberBrot/monque/pull/575) [`146ca89`](https://github.com/ueberBrot/monque/commit/146ca89d7cfa7ce01c66ddcc426ca7cb0c8546b5) - Filter processing-only change stream updates to reduce notification overhead while retaining scheduling and completion signals.

- [#575](https://github.com/ueberBrot/monque/pull/575) [`146ca89`](https://github.com/ueberBrot/monque/commit/146ca89d7cfa7ce01c66ddcc426ca7cb0c8546b5) - Reduce idle polling to one indexed read across eligible job names on collections with default binary collation, avoiding atomic claim attempts for empty workers.

- [#575](https://github.com/ueberBrot/monque/pull/575) [`146ca89`](https://github.com/ueberBrot/monque/commit/146ca89d7cfa7ce01c66ddcc426ca7cb0c8546b5) - Omit job payloads from change stream notifications to reduce network traffic; workers still receive complete job data.

- [#575](https://github.com/ueberBrot/monque/pull/575) [`146ca89`](https://github.com/ueberBrot/monque/commit/146ca89d7cfa7ce01c66ddcc426ca7cb0c8546b5) - Wake persisted future jobs on schedule at startup and after draining due work, without waiting for the next safety poll.

- [#575](https://github.com/ueberBrot/monque/pull/575) [`146ca89`](https://github.com/ueberBrot/monque/commit/146ca89d7cfa7ce01c66ddcc426ca7cb0c8546b5) - Target scheduled wakeups to the relevant job names, reducing unrelated worker checks while keeping wakeup tracking bounded.

- [#575](https://github.com/ueberBrot/monque/pull/575) [`146ca89`](https://github.com/ueberBrot/monque/commit/146ca89d7cfa7ce01c66ddcc426ca7cb0c8546b5) - Preserve targeted job names when notifications overlap an active poll, with bounded tracking and full discovery when the name budget is exceeded.

## 1.15.0

### Minor Changes

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add `enqueueMany()` to submit jobs in a batch with per-job scheduling and deduplication. The result reports inserted and deduplicated counts. Job identifiers and configured payload limits are checked before writing; database failures preserve the driver's partial-result details in `ConnectionError.cause`.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Schedulers with `leaseDuration` enabled periodically recover abandoned jobs without requiring a restart. Recovery runs after each heartbeat and can be disabled with `recoverStaleJobs: false`.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add `getProcessingState(name?)` to inspect the scheduler identity and distinguish local worker pauses from an instance-wide pause.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add `pause()`, `resume()`, and `isPaused()` for local execution control, optionally scoped to one job name. Running jobs and heartbeats continue while new work waits; resuming wakes polling without a restart. Other scheduler instances are unaffected.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Override `maxRetries`, `baseRetryInterval`, and `maxBackoffDelay` when registering a worker. Omitted values inherit scheduler defaults. Active executions retain their retry policy when their worker is replaced.

- [#538](https://github.com/ueberBrot/monque/pull/538) [`caa3a67`](https://github.com/ueberBrot/monque/commit/caa3a67f68d91aa3d75576d276f0b70fd788c50c) - Add optional `jobRetention.cancelled` to automatically delete cancelled jobs after a
  configured age. Cleanup uses the cancellation timestamp and the existing retention
  interval. Cancelled jobs remain indefinitely when the option is omitted.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add optional `leaseDuration` for long-running jobs. Heartbeats renew the claim using MongoDB's clock, including while handlers drain during graceful shutdown. Expired claims cannot renew or record a late result. Omit the option to retain absolute `lockTimeout` behavior, and upgrade every scheduler sharing the collection before enabling leases.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Include the official `@standard-schema/spec` package so schema interfaces resolve in installed applications without requiring a specific validation library.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Accept a Standard Schema compatible `schema` when registering a worker. Validate each claimed payload before invoking the handler, support asynchronous validators and transformed output, and fail invalid input once with structured `PayloadValidationError` issues. Stored input remains unchanged for retries and inspection.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Accept caller-owned MongoDB sessions in `enqueue()`, `enqueueMany()`, and `schedule()`, so job writes can commit or roll back with application data. Workers see transactional jobs only after commit, and native transaction errors retain the labels used by MongoDB's retry handling.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Expose effective local worker pause state in queue view summaries, including scheduler-wide pauses. State stays current when queue counts are cached.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Expose each local worker’s effective retry limit and backoff settings in queue view summaries, including inherited scheduler defaults.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Report whether each local worker has a Standard Schema payload validator in queue view summaries without exposing the validator itself.

### Patch Changes

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Return the existing active job when concurrent `enqueue()` or `schedule()` calls collide on the job-name and unique-key index. Unrelated database errors and collisions without an active matching job still reject.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Prevent a busy worker from starving later-registered workers when `instanceConcurrency` limits shared capacity. Polling resumes after the last worker served, including when a notification targets only the busy worker.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Prevent late handlers and heartbeats from changing a recovered job's newer execution when a scheduler ID is reused. Each execution now has its own claim ID. Upgrade all schedulers sharing the collection to apply the protection consistently; handlers still need to tolerate duplicate side effects.

- [#539](https://github.com/ueberBrot/monque/pull/539) [`3eeb414`](https://github.com/ueberBrot/monque/commit/3eeb4146fabbb2eaf4065ae0162993a979b4bd9f) - Clear the shutdown deadline after running jobs finish so Node.js can exit promptly,
  without waiting for the rest of `shutdownTimeout` (30 seconds by default).

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Wake local workers when an execution finishes, so queued jobs can use freed capacity without waiting for the polling interval when MongoDB change streams are unavailable.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Avoid overlapping heartbeat maintenance calls when MongoDB responds more slowly than the heartbeat interval. Later heartbeats continue after a failed call.

- [#537](https://github.com/ueberBrot/monque/pull/537) [`40fd4be`](https://github.com/ueberBrot/monque/commit/40fd4bedeacfd114315eb045809ff8eda1307983) - Preserve running jobs when replacing a worker with `register(..., { replace: true })`.
  Existing jobs continue to count toward concurrency limits, appear in Queue Views, and
  finish before graceful shutdown returns.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Track overlapping executions of a recovered job separately. If the same scheduler claims the job again before its old handler finishes, worker concurrency, active counts, heartbeats, and graceful shutdown continue to account for both handlers.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Reject invalid numeric scheduler options at construction. Timer intervals outside the supported range now fail clearly instead of causing rapid polling. Existing zero limits, fractional durations, disabled statistics caching, and immediate retention remain supported.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Reject non-finite, negative, and fractional worker concurrency during registration, before changing an existing worker. Zero concurrency remains supported.

## 1.14.0

### Minor Changes

- [#535](https://github.com/ueberBrot/monque/pull/535) [`b55958e`](https://github.com/ueberBrot/monque/commit/b55958ebeb500c29bb3b2ec79680a4691e954fd9) - Throw `NonRetryableError` from a worker to mark a job failed immediately without automatic
  retries. Recurring jobs stop too. Failure events report `willRetry: false`, while manual
  retry remains available after fixing the cause. Ordinary errors keep their existing retry policy.

## 1.13.0

### Minor Changes

- [#532](https://github.com/ueberBrot/monque/pull/532) [`44126e3`](https://github.com/ueberBrot/monque/commit/44126e35f5b55627ad898d789956dbfee580b26b) - Support an optional IANA `timezone` on recurring schedules, persisted with the job and
  used for initial and subsequent cron occurrences. Omitted timezones preserve server-local
  behavior. Upgrade all workers sharing a collection before enabling timezone schedules.

## 1.12.3

### Patch Changes

- [#529](https://github.com/ueberBrot/monque/pull/529) [`8478d5b`](https://github.com/ueberBrot/monque/commit/8478d5b52d4f74985bc304b5d96a06da413d1f14) - Fix backward cursor pagination so earlier pages do not repeat jobs from the previous page, including when sorting by date.

- [#529](https://github.com/ueberBrot/monque/pull/529) [`8478d5b`](https://github.com/ueberBrot/monque/commit/8478d5b52d4f74985bc304b5d96a06da413d1f14) - Check all workers when a full-poll notification arrives alongside notifications for specific job names, avoiding delays for other pending jobs.

- [#529](https://github.com/ueberBrot/monque/pull/529) [`8478d5b`](https://github.com/ueberBrot/monque/commit/8478d5b52d4f74985bc304b5d96a06da413d1f14) - Run jobs near their scheduled times when several future jobs are queued together, instead of delaying later jobs until the next safety poll.

- [#529](https://github.com/ueberBrot/monque/pull/529) [`8478d5b`](https://github.com/ueberBrot/monque/commit/8478d5b52d4f74985bc304b5d96a06da413d1f14) - Reduce database queries while polling idle workers with high concurrency, while still filling available slots when jobs are waiting.

- [#529](https://github.com/ueberBrot/monque/pull/529) [`8478d5b`](https://github.com/ueberBrot/monque/commit/8478d5b52d4f74985bc304b5d96a06da413d1f14) - Bulk retries use less memory for large sets of jobs and wake workers as retried jobs become available.

## 1.12.2

### Patch Changes

- [#527](https://github.com/ueberBrot/monque/pull/527) [`85c113b`](https://github.com/ueberBrot/monque/commit/85c113bd96597563c350ff723b04f1f7b27db13d) - Preserve pending-job wakeups when change streams disconnect or reconnect.

## 1.12.1

### Patch Changes

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Require listing limits of 1–1,000 and non-negative safe integer offsets, rejecting
  invalid values with `InvalidJobQueryError`. Defaults are unchanged; paginate instead
  of requesting unlimited results or more than 1,000 jobs per page.

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Fall back to polling after the configured change-stream retry limit when repeated
  connection attempts fail.

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Keep newly queued jobs processing promptly during continuous job arrivals, without
  waiting for notifications to pause.

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Reject empty Job Name filters with `InvalidJobQueryError` to prevent accidentally
  reading or modifying all jobs. Omit the name filter to intentionally include all Job Names.

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Prevent a throwing `job:start` listener from permanently reducing worker capacity
  and stalling subsequent jobs.

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Reject MongoDB operators, invalid statuses, and invalid date bounds in job filters
  with `InvalidJobQueryError`, preventing unintended reads and bulk actions. Invalid
  single-job IDs return `null`.

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Keep periodic polling active during continuous notifications so jobs for quieter
  workers and scheduled jobs are still discovered.

## 1.12.0

### Minor Changes

- [#522](https://github.com/ueberBrot/monque/pull/522) [`75b43f4`](https://github.com/ueberBrot/monque/commit/75b43f4802587c8d32188d712c0750b6b5333571) - - Add `getJobSummariesWithCursor()` to paginate job metadata without loading payloads, and improve pagination filtered by job name or status. Cursor queries now have a 30-second execution limit.
  - Allow hexadecimal strings in `getJob()`. Invalid or missing IDs return `null`.
  - Reduce database load from concurrent statistics requests. Queue View counts now also respect `statsCacheTtlMs` (5 seconds by default; `0` disables cached results), while worker activity stays current. Job management actions invalidate cached counts.
  - Add an optional exact job name filter to `getQueueViewSummaries({ name })`, reducing database work when inspecting a single Queue View. Calling without a filter continues to return all Queue Views.
  - Prevent timer overflow warnings and unnecessary scheduler wakeups for jobs scheduled more than approximately 25 days ahead.

## 1.11.0

### Minor Changes

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Update cron-parser from 5.5.0 to 5.10.1.

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Require MongoDB driver ^7.6.0 instead of ^7.2.0.

### Patch Changes

- [#518](https://github.com/ueberBrot/monque/pull/518) [`1f522f7`](https://github.com/ueberBrot/monque/commit/1f522f71ec620d3f9478e3b11c098a3914f75d02) - Wake locally scheduled retries without waiting for change-stream delivery or the safety poll interval.

## 1.10.1

### Patch Changes

- [#478](https://github.com/ueberBrot/monque/pull/478) [`39961c3`](https://github.com/ueberBrot/monque/commit/39961c35fc0870e4c324b4e2d2de72f883914cae) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Notify local schedulers after bulk retry moves jobs back to pending so retried jobs wake promptly instead of waiting for polling.

## 1.10.0

### Minor Changes

- [#474](https://github.com/ueberBrot/monque/pull/474) [`aa09f65`](https://github.com/ueberBrot/monque/commit/aa09f652efc4feb5b692c71d8f072d3aa60e5a0e) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add dashboard-grade job listing and queue view APIs.

## 1.9.0

### Minor Changes

- [#424](https://github.com/ueberBrot/monque/pull/424) [`ed4f7fb`](https://github.com/ueberBrot/monque/commit/ed4f7fb78ff4966de02d71383a2033c3f9b13918) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add public Queue View summaries for persisted Job Names, registered Workers, Job statistics,
  and local Worker capacity.

## 1.8.0

### Minor Changes

- [#386](https://github.com/ueberBrot/monque/pull/386) [`5a15015`](https://github.com/ueberBrot/monque/commit/5a15015e17348ece53991f0c9bcc2c49bad05c7c) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/core: mongodb (^7.1.1 → ^7.2.0)
  - @monque/tsed: mongodb (^7.1.1 → ^7.2.0)

### Patch Changes

- [#412](https://github.com/ueberBrot/monque/pull/412) [`60deedf`](https://github.com/ueberBrot/monque/commit/60deedf1ca0ecd00297eec12e2a2b9009a1fb25e) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Avoid emitting `job:cancelled` for no-op cancellations.

  - Keep `cancelJob()` idempotent for already-cancelled jobs.
  - Emit `job:cancelled` only when a job transitions from `pending` to `cancelled`.

## 1.7.2

### Patch Changes

- [#329](https://github.com/ueberBrot/monque/pull/329) [`0f8ff15`](https://github.com/ueberBrot/monque/commit/0f8ff15ce1b22f1a56d935ce3398863ed45e63f8) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add jitter to exponential backoff to prevent thundering-herd retries

- [#330](https://github.com/ueberBrot/monque/pull/330) [`1cbb22b`](https://github.com/ueberBrot/monque/commit/1cbb22b10885b6d886d6c4c00c03361356784720) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add `name` prefix to atomic claim compound index for per-worker scan efficiency

## 1.7.1

### Patch Changes

- [#300](https://github.com/ueberBrot/monque/pull/300) [`2e309e8`](https://github.com/ueberBrot/monque/commit/2e309e8ad99143d6c2ba36e139848ff98d83571b) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/core: mongodb (^7.1.0 → ^7.1.1)
  - @monque/tsed: mongodb (^7.1.0 → ^7.1.1)

## 1.7.0

### Minor Changes

- [#249](https://github.com/ueberBrot/monque/pull/249) [`2c7c079`](https://github.com/ueberBrot/monque/commit/2c7c0790d96b95efef4db2afb96204999d11cded) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add deprecation console warning for `defaultConcurrency` and `maxConcurrency` options.

- [#260](https://github.com/ueberBrot/monque/pull/260) [`c11798b`](https://github.com/ueberBrot/monque/commit/c11798be15ffb9f78abdc4432a954db4a17a05cc) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Parallelized job acquisition in the poll loop using `Promise.allSettled` to lower wall-clock acquisition latency / reduce serialized DB waits (fans out one `findOneAndUpdate` per free slot).

### Patch Changes

- [#269](https://github.com/ueberBrot/monque/pull/269) [`cb707b9`](https://github.com/ueberBrot/monque/commit/cb707b904406ad92a3bbf833c570a92868e7f3d9) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Validate job names and unique keys at the public API boundary so invalid identifiers fail fast before reaching MongoDB operations.

- [#266](https://github.com/ueberBrot/monque/pull/266) [`9c75d1c`](https://github.com/ueberBrot/monque/commit/9c75d1cde5330c4495ed930e4fb20fb5ad86a03e) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Fix `.then()` to `.finally()` in `executePollAndScheduleNext` to ensure the next poll is always scheduled, even if `scheduleNextPoll` throws. This prevents silently swallowed rejections when the callback in `.then()` throws.

- [#258](https://github.com/ueberBrot/monque/pull/258) [`218d398`](https://github.com/ueberBrot/monque/commit/218d3983bfb8e6b55d1a185378a4489650d7ec32) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Replace `getActiveJobs()` array allocation with `getActiveJobCount()` in shutdown path. The previous implementation created a throw-away `string[]` on every call just to check `.length`. The new method returns a count directly using `Map.size`, avoiding unnecessary array allocations during shutdown polling.

- [#259](https://github.com/ueberBrot/monque/pull/259) [`b0babc4`](https://github.com/ueberBrot/monque/commit/b0babc4c7a87020b39d0622ada388a4adf7d815c) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Replace the O(workers) iteration in `getTotalActiveJobs()` with an O(1) counter that updates on job acquisition and completion.

- [#263](https://github.com/ueberBrot/monque/pull/263) [`a30186f`](https://github.com/ueberBrot/monque/commit/a30186f24859bcdd9776fede95c848d1bdac3b32) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add compound index for job retention to avoid collection scan during cleanup

- [#264](https://github.com/ueberBrot/monque/pull/264) [`c2b046e`](https://github.com/ueberBrot/monque/commit/c2b046e13ec08814a9a9cd81415b7815499116a1) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Deduplicate `new Date()` calls in update operations. Instead of creating multiple `new Date()` instances milliseconds apart within the same logical operation, methods like `cancelJob`, `retryJob`, and `completeJob` now capture a single `const now = new Date()` and reuse it for all timestamp fields, ensuring consistent timestamps.

- [#265](https://github.com/ueberBrot/monque/pull/265) [`79300c0`](https://github.com/ueberBrot/monque/commit/79300c0d725994f7c9b33e3cf6d6b6217dec26d2) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Optimize `cancelJob`, `retryJob`, and `rescheduleJob` by removing redundant `findOne` pre-checks. These operations now use an optimistic `findOneAndUpdate` first, reducing database round-trips for the common happy paths.

- [#262](https://github.com/ueberBrot/monque/pull/262) [`1b6e29f`](https://github.com/ueberBrot/monque/commit/1b6e29fdcde765beeacf26785253b5cf8c96a145) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Removed redundant `$unset` operations for `heartbeatInterval` on job completion/failure to improve performance and retain observability metadata.

- [#257](https://github.com/ueberBrot/monque/pull/257) [`d71049d`](https://github.com/ueberBrot/monque/commit/d71049da3054de02f3cdd2ad27c021c82f463060) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Replace the `setInterval(100)` busy-loop in `stop()` with a reactive drain promise that resolves instantly when all active jobs finish.

- [#267](https://github.com/ueberBrot/monque/pull/267) [`965f8aa`](https://github.com/ueberBrot/monque/commit/965f8aa90742b9ea8e19685898216c6ad3af5011) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Set maxListeners to 20 on Monque EventEmitter to prevent memory leaks in long-running processes.

## 1.6.0

### Minor Changes

- [#232](https://github.com/ueberBrot/monque/pull/232) [`c3d2c83`](https://github.com/ueberBrot/monque/commit/c3d2c83b89d3fc8e77ec1958695d05b68f357d8d) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add adaptive poll scheduling and targeted change stream processing

  - **Adaptive polling**: When change streams are active, safety polling runs at `safetyPollInterval` (default 30s) instead of the fast `pollInterval`. Falls back to `pollInterval` when change streams are unavailable.
  - **Targeted polling**: Change stream events now leverage the full document to poll only the specific worker(s) for the affected job type, skipping unrelated workers.
  - **Wakeup timers**: Future-dated jobs (`nextRunAt > now`) get a precise wakeup timer instead of waiting for the next poll cycle.
  - **Local pending-job notifications**: Jobs created or moved back to `pending` by the local scheduler now trigger the same targeted polling and wakeup-timer path immediately, avoiding startup races before the change stream cursor is fully ready.
  - **Slot-freed re-polling**: When a job completes or permanently fails, a targeted re-poll immediately picks up the next waiting job for that worker.
  - **Re-poll queuing**: Poll requests arriving while a poll is running are queued and executed after, preventing silently dropped change-stream-triggered polls.
  - New configuration option: `safetyPollInterval` (default: 30000ms).

## 1.5.2

### Patch Changes

- [#227](https://github.com/ueberBrot/monque/pull/227) [`e9208ca`](https://github.com/ueberBrot/monque/commit/e9208ca5c985d84d023161560d5d3ba195394fe1) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Prevent change stream reconnection attempts from running after the scheduler stops. This clears pending reconnect timers during shutdown and adds coverage for the stop-during-backoff scenario.

## 1.5.1

### Patch Changes

- [#211](https://github.com/ueberBrot/monque/pull/211) [`7181215`](https://github.com/ueberBrot/monque/commit/7181215abac2b5cd231c63f10bf718f0314cc09f) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Close shutdown race condition window by stopping timers before setting isRunning flag

## 1.5.0

### Minor Changes

- [#196](https://github.com/ueberBrot/monque/pull/196) [`6a37fc4`](https://github.com/ueberBrot/monque/commit/6a37fc49be87006bc3bd7aa76bf7ba49978b43b5) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add payload size validation, instance collision detection, bulk job operations, and stats caching.

  - feat: BSON payload size validation with configurable `maxPayloadSize` and `PayloadTooLargeError`
  - feat: instance collision detection — prevents duplicate `schedulerInstanceId` conflicts with `ConnectionError`
  - feat: bulk `cancelJobs()`/`retryJobs()` via `updateMany` for O(1) DB round-trips
  - feat: TTL+LRU cache for `getQueueStats()` with configurable `statsCacheTtlMs`
  - refactor: extract `LifecycleManager` service for timer/interval management and `cleanupJobs`
  - refactor: deduplicate facade JSDoc via `@inheritdoc` references (~40% line reduction in `Monque` class)

## 1.4.0

### Minor Changes

- [#188](https://github.com/ueberBrot/monque/pull/188) [`9ce0ade`](https://github.com/ueberBrot/monque/commit/9ce0adebda2d47841a4420e94a440b62d10396a0) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Optimize MongoDB index creation by batching 7 sequential `createIndex()` calls into a single `createIndexes()` call. This reduces index creation from 7 round-trips to 1, significantly speeding up `initialize()` on first run.

  Also adds `skipIndexCreation` option to `MonqueOptions` for production deployments where indexes are managed externally (e.g., via migrations or DBA tooling).

### Patch Changes

- [#187](https://github.com/ueberBrot/monque/pull/187) [`67c9d9a`](https://github.com/ueberBrot/monque/commit/67c9d9a2a5df6c493d5f51c15a33cd38db49cbe0) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Use atomic `findOneAndUpdate` with status preconditions in `completeJob` and `failJob` to prevent phantom events when the DB write is a no-op. Events are now only emitted when the transition actually occurred, and `willRetry` is derived from the actual DB document state.

- [#173](https://github.com/ueberBrot/monque/pull/173) [`df0630a`](https://github.com/ueberBrot/monque/commit/df0630a5e5c84e3216f5b65a999ce618502f89ab) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Replace unsafe `as unknown as WithId<Job>` type casts in `job-manager` with bracket notation, consistent with the existing pattern in `retryJob`.

- [#186](https://github.com/ueberBrot/monque/pull/186) [`5697370`](https://github.com/ueberBrot/monque/commit/5697370cf278302ffa6dcaaf0a4fb34ed9c3bc00) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Replace 7 unsafe `error as Error` casts with a new `toError()` utility that safely normalizes unknown caught values into proper `Error` instances, preventing silent type lies when non-Error values are thrown.

- [#189](https://github.com/ueberBrot/monque/pull/189) [`1e32439`](https://github.com/ueberBrot/monque/commit/1e324395caf25309dfb7c40bc35edac60b8d80ad) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Extract `documentToPersistedJob` mapper into a standalone function for testability and add round-trip unit tests to guard against silent field-dropping when new Job fields are added.

## 1.3.0

### Minor Changes

- [#158](https://github.com/ueberBrot/monque/pull/158) [`2f83396`](https://github.com/ueberBrot/monque/commit/2f833966d7798307deaa7a1e655e0623cfb42a3e) Thanks [@renovate](https://github.com/apps/renovate)! - mongodb (^7.0.0 → ^7.1.0)

### Patch Changes

- [#160](https://github.com/ueberBrot/monque/pull/160) [`b5fcaf8`](https://github.com/ueberBrot/monque/commit/b5fcaf8be2a49fb1ba97b8d3d9f28f00850f77a1) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Fix race condition where concurrent poll cycles could exceed workerConcurrency limit. Added a guard to prevent overlapping poll() execution from setInterval and change stream triggers.

## 1.2.0

### Minor Changes

- [#112](https://github.com/ueberBrot/monque/pull/112) [`9b7f44f`](https://github.com/ueberBrot/monque/commit/9b7f44f5c1f6b4aa4215e571189cc03cbaa49865) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add instance-level concurrency throttling and deprecated old naming conventions.

  - Added `instanceConcurrency` option (formerly `maxConcurrency`) to limit the total number of jobs processed concurrently across all workers on a single Monque instance.
  - Added `workerConcurrency` as a clearer alias for `defaultConcurrency`.
  - Deprecated `maxConcurrency` and `defaultConcurrency` in favor of the new explicit names. They will be removed in the next major version.

## 1.1.2

### Patch Changes

- [#92](https://github.com/ueberBrot/monque/pull/92) [`e90bdb1`](https://github.com/ueberBrot/monque/commit/e90bdb1ef848398d08346e5bf165d146a8d710b5) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Remove ts-reset global type leakage from published source to prevent dependency errors and unintended global type changes in consumer projects.

## 1.1.1

### Patch Changes

- [#90](https://github.com/ueberBrot/monque/pull/90) [`0364f4b`](https://github.com/ueberBrot/monque/commit/0364f4b9452bc6b81961fce896ebcaeecbaafa58) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add missing LICENSE and optimize build configuration (source maps, quality gates) for better developer experience and reliability.

## 1.1.0

### Minor Changes

- [#75](https://github.com/ueberBrot/monque/pull/75) [`ebb3a23`](https://github.com/ueberBrot/monque/commit/ebb3a230ec1cd59f381cd22dca19d71b0e568829) Thanks [@ueberBrot](https://github.com/ueberBrot)! - **Management APIs**: Introduced a comprehensive suite of management APIs for monitoring and controlling job queues:

  - **Single Job Management**: `cancelJob`, `retryJob`, `rescheduleJob`, `deleteJob`
  - **Bulk Operations**: `cancelJobs`, `retryJobs`, `deleteJobs` with rich filtering
  - **Cursor Pagination**: `getJobsWithCursor` for stable, efficient iteration over large datasets
  - **Statistics**: `getQueueStats` for monitoring queue health and performance

  **Events**: New events for observability include `job:cancelled`, `job:retried`, and `job:deleted`.

## 1.0.0

### Major Changes

- [#72](https://github.com/ueberBrot/monque/pull/72) [`448bc3e`](https://github.com/ueberBrot/monque/commit/448bc3ee2fddc1e7f5911331fec19e8995ac44ff) Thanks [@ueberBrot](https://github.com/ueberBrot)! - v1.0.0 Stable Release

## 0.3.0

### Minor Changes

- [#67](https://github.com/ueberBrot/monque/pull/67) [`75fafcd`](https://github.com/ueberBrot/monque/commit/75fafcd474277de581d127bc6b60e73f04dff9dc) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/core: cron-parser (^5.4.0 → ^5.5.0)

## 0.2.0

### Minor Changes

- [#7](https://github.com/ueberBrot/monque/pull/7) [`eab1ab7`](https://github.com/ueberBrot/monque/commit/eab1ab710db66f84ad5d7edb9f42864619a1276f) Thanks [@ochrstn](https://github.com/ochrstn)! - API Rename: `worker()` → `register()`

  The public method for registering job handlers has been renamed from `worker()` to `register()` for improved API clarity.

  **Before:**

  ```typescript
  monque.worker("send-email", async (job) => {
    await sendEmail(job.data);
  });
  ```

  **After:**

  ```typescript
  monque.register("send-email", async (job) => {
    await sendEmail(job.data);
  });
  ```

  This is a **breaking change** for users upgrading from earlier versions. Update all `monque.worker()` calls to `monque.register()`.

- [#29](https://github.com/ueberBrot/monque/pull/29) [`5ac7759`](https://github.com/ueberBrot/monque/commit/5ac775965f9f2ab27211b02d7b048613e48705b2) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Upgrade Node.js Engine to >=22.0.0

  This release updates the `engines.node` requirement in `package.json` to `>=22.0.0`.

  **Breaking Change:** Users on Node.js versions older than 22.0.0 will no longer be able to install or use this package. Please upgrade to Node.js 22 (LTS) or later.

### Patch Changes

- [#48](https://github.com/ueberBrot/monque/pull/48) [`f37b90d`](https://github.com/ueberBrot/monque/commit/f37b90d51ab2773c405c34d423ce1810bbe50273) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Fix race condition in `poll()` where jobs could be processed after shutdown was initiated.

## 0.1.0

### Minor Changes

- [`fe193bb`](https://github.com/ueberBrot/monque/commit/fe193bb3d840667dded3c3ea093a464d3b1852ba) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Initial pre-release of Monque core.

  - MongoDB-backed scheduler with atomic claiming/locking to prevent duplicate processing across multiple instances.
  - Workers + concurrency controls for background job processing.
  - Enqueue immediate jobs and schedule recurring jobs via 5-field cron expressions.
  - Built-in retries with configurable exponential backoff.
  - Heartbeats, stale job detection, and recovery on startup.
  - Event-driven observability for job lifecycle events (with change streams support and polling as a safety net).
