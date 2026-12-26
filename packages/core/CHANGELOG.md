# @monque/core

## 2.0.0-next.0

### Major Changes

- [#734](https://github.com/ueberBrot/monque/pull/734) [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084) - Job handlers receive `{ signal }` as a second argument, and `dispose()` aborts it when a job outlasts `shutdownTimeout`. If your code calls a `JobHandler` itself, pass a signal as well.

- [#796](https://github.com/ueberBrot/monque/pull/796) [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256) - `new Monque(db)` throws a `MonqueError` if the write concern of the database is `w: 0`. Before, workers claimed jobs with it but never ran them, and each `enqueue()` with a `uniqueKey` failed. This also applies to processes that only enqueue jobs. Pass the same database with another write concern.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `avgProcessingDurationMs` in job counts is now `avgTimeToCompletionMs`, because it includes the time that a job waits. This also applies to responses of the Management API.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - The `workerConcurrency` option is now `defaultWorkerConcurrency`. The deprecated `defaultConcurrency` and `maxConcurrency` are gone, use `defaultWorkerConcurrency` and `instanceConcurrency`. 2.0 ignores the old names without a warning.

- [#763](https://github.com/ueberBrot/monque/pull/763) [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446) - `schedule()`, `getNextCronDate()` and `validateCronExpression()` reject cron expressions that do not have five fields, `@secondly`, and expressions with `H`. Before, an expression with a missing field, such as `9 * * 1`, ran every minute for an hour, and `H` got another random value after each run. Stored jobs with such an expression continue to run.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - Cursors have one format now, so 1.x and 2.0 can reject each other's cursors with `InvalidCursorError`. Start again from the first page after the upgrade, and also while both versions run side by side.

- [#732](https://github.com/ueberBrot/monque/pull/732) [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0) - Every claim is now a lease of 5 minutes that heartbeats renew, so a healthy job can run longer than 30 minutes without starting a second time, and a job of a crashed instance runs again within about 5 minutes. Upgrade from 1.15 or later, and set `leaseDuration` on your 1.x schedulers first if jobs run longer than 30 minutes or you set a longer `lockTimeout`.

- [#735](https://github.com/ueberBrot/monque/pull/735) [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60) - The Effect API moved to the new `@monque/effect` package: `@monque/core/effect`, `monque.effects`, `Monque.scoped()` and the `MonqueEffect` export of `@monque/core` are gone. Use `MonqueScheduler.make()` instead of `Monque.scoped()` and `MonqueSchedulerOptions` instead of `MonqueEffectOptions`, and call operations on the scheduler that it returns, also in the `setup` callback of `MonqueScheduler.layer()`.

- [#748](https://github.com/ueberBrot/monque/pull/748) [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63) - `initialize()` creates three fewer indexes, which makes writes cheaper: `name_1_status_1`, `lastHeartbeat_1_status_1` and `status_1_lockedAt_1_lastHeartbeat_1`. Existing collections keep them until you drop them.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - Remove `getJobs()`, its Effect version and `GetJobsFilter`. Use `getJobsWithCursor()`, which takes the same conditions in `filter`, sorts by ID unless you pass `sort`, returns 50 jobs per page by default, and pages with a cursor instead of `skip`.

- [#736](https://github.com/ueberBrot/monque/pull/736) [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4) - The `instrumentation` option is a plain hook, `start(operation, { background })`, without Effect types, so you can connect Monque to any tracing or metrics library.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - Remove the exports `applyJitter`, `calculateBackoff`, `calculateBackoffDelay`, `DEFAULT_BASE_INTERVAL`, `DEFAULT_MAX_BACKOFF_DELAY`, `DEFAULT_JITTER_FACTOR`, `validateJobName` and `validateUniqueKey`. Monque applies backoff itself, and `enqueue()` rejects invalid names and keys.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `isHealthy()` is now `isRunning()`. It tells whether the scheduler is started and does not ask MongoDB. The health response of the Management API contains `scheduler.running` instead of `scheduler.healthy`.

- [#752](https://github.com/ueberBrot/monque/pull/752) [`c5e6bce`](https://github.com/ueberBrot/monque/commit/c5e6bce9e790fd066c682e27a09b4e0ecd69fe35) - A listener that throws no longer makes a scheduler method reject. The other listeners still run, and the `scheduler:error` event reports the error, also if the promise of an async listener rejects. Without a listener for `scheduler:error`, it becomes an uncaught exception.

- [#762](https://github.com/ueberBrot/monque/pull/762) [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106) - `failReason` keeps the first 10,000 characters of an error message. Before, a very long message could make the document too large for MongoDB. The failure was then not stored, and the job ran again without end. The event `job:fail` still has the complete error.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `maxRetries` is now `maxAttempts`, because it always counted the first attempt too. Keep your value, but replace `0` with `1`. 2.0 ignores the old name.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - `initialize()` no longer adds a priority to jobs that were created before 1.18. Start 1.22 once before you upgrade, otherwise these jobs run after all others.

- [#736](https://github.com/ueberBrot/monque/pull/736) [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4) - `openTelemetry()` takes `{ tracerProvider, meterProvider }`, uses the global providers by default, and only needs `@opentelemetry/api`. Remove `@effect/opentelemetry`, the `metrics` option and `metricProducer`: metrics now reach your meter provider directly, under the scope `@monque/core` for all schedulers.

- [#762](https://github.com/ueberBrot/monque/pull/762) [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106) - A payload can have at most 16,711,680 bytes, also without `maxPayloadSize`, and the option does not accept more. Before, a job of almost 16 MB was stored, but MongoDB had no room for the fields of its claim. The job could never run, and it blocked the later jobs of its name.

- [#732](https://github.com/ueberBrot/monque/pull/732) [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0) - Remove the `lockTimeout`, `heartbeatInterval` and `recoverStaleJobs` options. Use `leaseDuration` instead: the heartbeat runs every tenth of it, but at least every 30 seconds, and every instance recovers expired leases.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - The `job:error` event is now `scheduler:error`. It reports errors of the scheduler, and failed jobs still emit `job:fail`.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - A scheduler that is not initialized, is disposed or has the `schedulerInstanceId` of another active scheduler throws a `SchedulerStateError` instead of a `ConnectionError`.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - Bulk actions select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`. This also applies to requests to the Management API. All methods with a filter now throw an `InvalidJobQueryError` for an unknown key or a filter that is not a plain object, and bulk actions also for a key without a value, instead of matching every job.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - The `statsCacheTtlMs` option is now `statsCacheTtl`, like the other options in milliseconds. 2.0 ignores the old name.

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - Remove `isPendingJob`, `isProcessingJob`, `isCompletedJob`, `isFailedJob` and `isCancelledJob`. Compare the status instead, for example `job.status === JobStatus.FAILED`.

- [#773](https://github.com/ueberBrot/monque/pull/773) [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f) - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` are now required for each worker in the queue views. If you pass your own scheduler object to the Management API, return all five, otherwise the request fails with status 500.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - All Monque packages now share one version and require each other at that version or later. Upgrade them together.

### Minor Changes

- [#734](https://github.com/ueberBrot/monque/pull/734) [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084) - Telemetry reports a worker that rejects with an `AbortError` as `interrupted` instead of `failure`. The job is retried as before.

- [#734](https://github.com/ueberBrot/monque/pull/734) [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084) - Set `clock` to control timers and dates in tests, and `random` to get the same retry delays on every run.

- [#773](https://github.com/ueberBrot/monque/pull/773) [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f) - Update `cron-parser` to 5.12, which corrects dates at a clock change around midnight. In spring, a recurring job no longer skips a day. In autumn, a job in the repeated hour after midnight runs at the first occurrence, as at any other hour.

- [#783](https://github.com/ueberBrot/monque/pull/783) [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465) - `@monque/core` exports `CursorDirectionType`, the type of the `direction` option of `getJobsWithCursor()`.

- [#751](https://github.com/ueberBrot/monque/pull/751) [`68fa71c`](https://github.com/ueberBrot/monque/commit/68fa71c270233b19a4650bda730da031c87a16fb) - `defineJob()` connects a job name with the type or the schema of its payload. Pass the definition instead of the name to `register()`, `enqueue()`, `enqueueMany()`, `now()`, `schedule()` and the `@Job` decorator of Ts.ED, and TypeScript checks the payload everywhere. The schema of a definition belongs in `defineJob()`. TypeScript rejects a `schema` in the options of `register()` or `@Job` next to a definition.

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - `deleteJob(id, { status })` deletes a job only if it still has this status, and fails with a `JobStateError` otherwise. The Management API uses it, so it answers `409` if the status of a job changes while `authorize` decides about its deletion. If you pass your own facade to the Management API, its `deleteJob` must pass the second argument on.

- [#735](https://github.com/ueberBrot/monque/pull/735) [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60) - The job that a handler receives is now typed as `PersistedJob`, so `job._id` is always defined.

- [#732](https://github.com/ueberBrot/monque/pull/732) [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0) - The result of a job now counts even if its lease expired, as long as no scheduler recovered the job in the meantime.

- [#753](https://github.com/ueberBrot/monque/pull/753) [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18) - `getJobsWithCursor()` and `getJobSummariesWithCursor()` accept `null` as `cursor`, so you can pass on the `cursor` of any page. An empty page has `null`, and the next call then starts at the first page.

- [#748](https://github.com/ueberBrot/monque/pull/748) [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63) - Jobs start sooner, and each slot runs more of them. The scheduler no longer collects jobs for 100 to 200 milliseconds before it claims them, it claims jobs for all free slots at the same time, and one update can claim many jobs. Workers that share `instanceConcurrency` divide its free slots, and a claimed job runs with the worker that is registered when it starts.

- [#775](https://github.com/ueberBrot/monque/pull/775) [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2) - `retryJob(id, { status })` retries a job only if it still has this status, and fails with a `JobStateError` otherwise.

- [#762](https://github.com/ueberBrot/monque/pull/762) [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106) - A job that still runs after `shutdownTimeout` keeps its lease until its handler ends. Before, its heartbeats stopped, so another scheduler could run the same job at the same time. If you use your own `clock`, its `setTimer` gets a third argument: with `{ keepAlive: false }`, the timer must not keep the process running.

- [#740](https://github.com/ueberBrot/monque/pull/740) [`4789765`](https://github.com/ueberBrot/monque/commit/4789765c65cbe0d63fe4ccb450e14cd94a183093) - `@monque/core` no longer installs `effect`. A project that does not use Effect installs much less.

### Patch Changes

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - `avgTimeToCompletionMs` is never negative, also if the clocks of two servers differ. A negative average made the queue views of the Management API fail.

- [#736](https://github.com/ueberBrot/monque/pull/736) [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4) - Dispatching and recovering jobs start their own traces instead of joining the trace of the request that started the scheduler.

- [#732](https://github.com/ueberBrot/monque/pull/732) [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0) - Fix a single scheduler that ran jobs twice after its handlers blocked the event loop longer than the lease. A scheduler also checks that it still owns a job before it starts one when the claim took a tenth of the lease or 30 seconds.

- [#797](https://github.com/ueberBrot/monque/pull/797) [`9a04acd`](https://github.com/ueberBrot/monque/commit/9a04acd56cfcbdf50490b324a54c3ee487a814da) - `register()` and `now()` read options that a class instance has as getters. Before, they ignored them without a warning, so a worker ran with the default concurrency, and `now()` could store a job outside its transaction. `now()` reads only `priority` and `session`, as its type says.

- [#732](https://github.com/ueberBrot/monque/pull/732) [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0) - `stop()` and `dispose()` now wait for claims that are still on their way to MongoDB. Before, closing the MongoDB client right after `dispose()` could leave a job in `processing` until its lease expired. A job whose handler did not start before the shutdown goes back to `pending` and uses no attempt.

- [#796](https://github.com/ueberBrot/monque/pull/796) [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256) - If your instrumentation calls `dispose()` while `initialize()` starts, `dispose()` now waits until the initialization ended. Before, it could settle while a command to MongoDB still ran.

- [#796](https://github.com/ueberBrot/monque/pull/796) [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256) - `dispose()` works if a subclass overrides `stop()` and it throws, rejects or waits. From the call on, no other job starts, running handlers keep the `shutdownTimeout`, and a failed `stop()` rejects the disposal after its last step. Before, jobs could still start, and after a `stop()` that threw at once, every later `dispose()` waited forever.

- [#763](https://github.com/ueberBrot/monque/pull/763) [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446) - Unique keys, `enqueueMany()`, and `retryJobs()` now handle write conflicts on a connection from another installed copy of the `mongodb` package, for example that of Mongoose. Before, a conflict rejected the call.

- [#762](https://github.com/ueberBrot/monque/pull/762) [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106) - The scheduler opens another Change Stream if MongoDB ends the current one, for example at a failover or after the collection was dropped. Before, it noticed nothing and found jobs of other processes only with the safety poll, every 30 seconds by default.

- [#783](https://github.com/ueberBrot/monque/pull/783) [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465) - The stack of a `NonRetryableError`, or of your own class that extends a Monque error, starts at the line that creates the error. Before, it started in a constructor.

- [#748](https://github.com/ueberBrot/monque/pull/748) [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63) - `job:complete` and `job:fail` no longer read the payload back from MongoDB, which makes jobs with large payloads faster. Their `job.data` is the object that the scheduler claimed. If your handler changes this object, the events show the change.

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - `cancelJobs()`, `retryJobs()` and `deleteJobs()` change only the jobs with the exact `name`, also in a collection with a collation that ignores case.

- [#795](https://github.com/ueberBrot/monque/pull/795) [`13b84ca`](https://github.com/ueberBrot/monque/commit/13b84ca3b4085506c2b2364aad48bc0e893c9795) - If a job handler freezes its `signal`, `dispose()` still aborts the other handlers. Before, they were not aborted, and `dispose()` rejected.

- [#783](https://github.com/ueberBrot/monque/pull/783) [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465) - The check for another scheduler with the same `schedulerInstanceId` reads from the primary, whatever the read preference of your client. Before, a secondary that lags behind could hide a running scheduler, or report one that had already stopped.

- [#783](https://github.com/ueberBrot/monque/pull/783) [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465) - `getJobsWithCursor()` and `getJobSummariesWithCursor()` read on past stored jobs whose sort date is missing, null, or outside the range of a JavaScript `Date`. Before, the cursor of such a job threw an `InvalidCursorError`, and a descending listing left out jobs without a date.

- [#769](https://github.com/ueberBrot/monque/pull/769) [`be962a4`](https://github.com/ueberBrot/monque/commit/be962a418ccfbecc8f7f27931c50dc1d0d0f354e) - If MongoDB is not available when a handler succeeds, the scheduler tries to store the result again for up to `leaseDuration`. Before, the job counted as failed or ran again after its lease. If a result was stored but its response got lost, the scheduler now emits `job:complete` or `job:fail`.

- [#762](https://github.com/ueberBrot/monque/pull/762) [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106) - A second `stop()` waits for the running jobs like the first one. Before, it returned at once, so code that then closed the MongoDB client could lose the result of a job.

- [#753](https://github.com/ueberBrot/monque/pull/753) [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18) - `isRecurringJob()` returns false for a stored job with an empty `repeatInterval`, because the scheduler never repeats it.

- [#774](https://github.com/ueberBrot/monque/pull/774) [`53784d2`](https://github.com/ueberBrot/monque/commit/53784d2543ef57bb69a0b4d0e835fe6a2945ff44) - A daily job runs only once on the day of the clock change in autumn. Before, a job at 2:30 in Berlin ran again at the second 2:30, if its first run ended after the clock change. The same applies to a job such as `*/5 0-22 * * *`. Only a job that runs in all 24 hours also runs in the repeated hour.

- [#756](https://github.com/ueberBrot/monque/pull/756) [`d6b402e`](https://github.com/ueberBrot/monque/commit/d6b402e7466b59c595263331954cee7d2a2ee81d) - If the write of a job's result fails, the scheduler now sends it a second time, unless no MongoDB server is available. Before, one failed write counted as a failed attempt, although the handler had succeeded.

- [#792](https://github.com/ueberBrot/monque/pull/792) [`ab9ee7d`](https://github.com/ueberBrot/monque/commit/ab9ee7d241200adbbb2d5a82e6048d2c254fd917) - If you change the `jobRetention` object after you created the scheduler, the change has no effect. Before, the scheduler used the new values without a check, and an invalid age could delete finished jobs too early.

- [#737](https://github.com/ueberBrot/monque/pull/737) [`96fa2dd`](https://github.com/ueberBrot/monque/commit/96fa2ddc22f15a888622d14513ef49ff3367b947) - Retrying a job whose unique key is in use by another pending or processing job now fails with a `JobStateError`. `retryJobs()` retries all other jobs and reports such jobs in `errors`.

- [#775](https://github.com/ueberBrot/monque/pull/775) [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2) - `getJobsWithCursor()` and `getJobSummariesWithCursor()` throw an `InvalidJobQueryError` for an unknown sort or `direction`. Before, an application that passed a sort from a request could reveal the order of payload values, and an unknown `direction` read the pages backward.

- [#739](https://github.com/ueberBrot/monque/pull/739) [`27ef637`](https://github.com/ueberBrot/monque/commit/27ef637e67f39fab5b5edc932436daa15961d808) - A stored job with a `nextRunAt` that JavaScript cannot represent no longer makes the scheduler query MongoDB ten times a second.

- [#743](https://github.com/ueberBrot/monque/pull/743) [`43cc92e`](https://github.com/ueberBrot/monque/commit/43cc92e765df2b2e3ae9b1290e639156a5e10ac8) - The average duration in `getQueueViewSummaries()` leaves out completed jobs without a creation or update date, like the one in `getQueueStats()`. Before, such jobs counted as 0 milliseconds.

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
