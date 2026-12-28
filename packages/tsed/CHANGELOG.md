# @monque/tsed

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

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - The API is smaller. These parts changed or are gone:

  - `MonqueService.getJob()` returns `null` for an invalid ID. Before, it threw a `MonqueError`.
  - Use `WorkerOptions` of `@monque/core` instead of `JobDecoratorOptions`.
  - `JobStore` no longer has the field `type`, which was always `"controller"`.
  - If a subclass of `MonqueModule` calls or overrides `registerJobs()`, use `registerJobs(monque)`.
  - `buildJobName`, `collectJobMetadata`, `getJobToken`, `resolveDatabase`, `validateDatabaseConfig`, `CollectedJobMetadata`, `InjectorFn`, `ProviderType` and `ProviderTypes.CRON` are gone. `MonqueModule` does their work.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `@Cron` jobs no longer multiply. The default `uniqueKey` is `cron:` and the full name of the job, for example `cron:report.daily`. Before, each start of the application added another recurring job if you did not set a `uniqueKey`. The upgrade guide shows how you delete the old jobs.

  - The payload of a `@Cron` job is `null` instead of `{}`.
  - `@Cron` accepts worker options such as `concurrency` and `maxAttempts`, and a definition as `name`.
  - `@Cron` no longer has the option `session`. To add a recurring job in a transaction, use `@Job` instead of `@Cron`, and call `MonqueService.schedule()` with the session in the transaction.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Each job runs in its own `DIContext`, also when an HTTP request or another job adds it. Before, `context()` and `inject()` in a job could return the services of a request, even of another user.

  - Job methods receive `{ signal }` as a second argument, so they can end long work when the application shuts down. If a job method already has an optional second parameter, remove it.
  - `context().get("MONQUE_JOB")` returns `undefined`. The job is the first argument of the job method, so pass it on.
  - An error in the `$onDestroy` hook of a request-scoped provider no longer changes the result of a job. `MonqueModule` logs it as `MONQUE_JOB_CLEANUP_ERROR`. Before, the job ran again.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Jobs start in the `$afterInit` hook, when the `$onInit` hooks of all providers are finished. If you call `injector().load()` yourself, without a Ts.ED platform, run `await $asyncEmit("$afterInit")` after it. Otherwise no job runs.

  - The application does not start if its `mongodb` package and the driver of Mongoose have different major versions. Before, calls such as `getJob()` failed later. Install the major version that Mongoose uses.
  - If `MonqueModule` cannot resolve the database, it throws a `MonqueError` instead of a `ConnectionError`. The message shows the name of a class token.
  - `dbToken` can point to an open Mongoose connection. It accepts the classes `MongooseService` and `Connection` without a type assertion.
  - A job controller with the scope `ProviderScope.REQUEST` can inject `DIContext`. Before, the application did not start.

### Minor Changes

- [#802](https://github.com/ueberBrot/monque/pull/802) [`329df09`](https://github.com/ueberBrot/monque/commit/329df09dec1ad36c1a00153d3d8f4cfab8eff1ac) - Change a job only if it still has the status that you expect. `deleteJob(id, { status })` and `retryJob(id, { status })` throw a `JobStateError` if the status is different.

  `cancelJob()`, `retryJob()`, `rescheduleJob()`, `setJobPriority()` and `deleteJob()` also accept the `ObjectId` of a job, for example `job._id`.

### Patch Changes

- Updated dependencies [[`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`329df09`](https://github.com/ueberBrot/monque/commit/329df09dec1ad36c1a00153d3d8f4cfab8eff1ac), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d)]:
  - @monque/core@2.0.0-next.0

## 1.19.0

### Minor Changes

- [#681](https://github.com/ueberBrot/monque/pull/681) [`1af454f`](https://github.com/ueberBrot/monque/commit/1af454f8682b10717d45e2e66dca2894f76719e0) - Release Monque-owned resources during application teardown by calling `dispose()`, including when job processing is disabled. Requires `@monque/core` 1.21.0 or later for terminal disposal. The application still owns its MongoDB connection.

## 1.18.1

### Patch Changes

- [#668](https://github.com/ueberBrot/monque/pull/668) [`295f8a2`](https://github.com/ueberBrot/monque/commit/295f8a2061298a198a070b03137d472c2820c406) - Support MongoDB Node.js drivers `^6.22.0 || ^7.8.0`. These minimum versions include the connection-pool timeout security fix.

## 1.18.0

### Minor Changes

- [#660](https://github.com/ueberBrot/monque/pull/660) [`1dfa7a2`](https://github.com/ueberBrot/monque/commit/1dfa7a264b65c07b11fa9935e0b6103461567992) - Expose `MonqueService.getJobSummariesWithCursor()` to read cursor-paginated job metadata without loading payloads from MongoDB.

### Patch Changes

- [#657](https://github.com/ueberBrot/monque/pull/657) [`233d522`](https://github.com/ueberBrot/monque/commit/233d52228a2520559344fe87ee6bd3800af39c6b) - Forward empty `@Cron` expressions to the scheduler for validation and propagate scheduling errors during initialization, instead of silently registering an unscheduled Worker.

- [#659](https://github.com/ueberBrot/monque/pull/659) [`1b48e8d`](https://github.com/ueberBrot/monque/commit/1b48e8dbbe8d8d648ba8abcb2fd49ddac0830cf7) - Fail job execution when the registered controller handler is missing or no longer callable, instead of reporting successful completion.

- [#658](https://github.com/ueberBrot/monque/pull/658) [`e00cca4`](https://github.com/ueberBrot/monque/commit/e00cca42e8d20c94d50e1a8c2871ea16f1183105) - Fix symbol-named `@Job` and `@Cron` handlers so they execute with the original controller instance and job.

## 1.17.0

### Minor Changes

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Add `MonqueService.setJobPriority(id, priority)` to change pending Job priorities.

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Support priority options in `MonqueService` and `@Cron`, including `priority` and `session` in `now()`. Requires `@monque/core` `^1.18.0`.

## 1.16.0

### Minor Changes

- [#589](https://github.com/ueberBrot/monque/pull/589) [`3fd5079`](https://github.com/ueberBrot/monque/commit/3fd50796372adf61d1b60ea3eb6b56ebe14212bd) - Update runtime dependencies.

## 1.15.0

### Minor Changes

- [#567](https://github.com/ueberBrot/monque/pull/567) [`4f066c2`](https://github.com/ueberBrot/monque/commit/4f066c234d95a32890d232c1232b71ba67de340d) - Bound future wakeup memory during repeated rescheduling while preserving nearby scheduled runs and polling for later jobs.

- [#576](https://github.com/ueberBrot/monque/pull/576) [`097d6cc`](https://github.com/ueberBrot/monque/commit/097d6cc8138414c6c9baac5d06f67b36971025b6) - Update runtime dependencies.

- [#572](https://github.com/ueberBrot/monque/pull/572) [`d9c9642`](https://github.com/ueberBrot/monque/commit/d9c96422dafe290c1f50d345d9f006a71425c371) - Update mongodb from ^7.6.0 to ^7.7.0.

## 1.14.0

### Minor Changes

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Expose `enqueueMany()` through the injected `MonqueService`, including producer-only applications, with per-job scheduling, deduplication, and batch result counts.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Expose local `pause()`, `resume()`, and `isPaused()` controls through `MonqueService`, including individual workers addressed by their fully qualified job names.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Accept Standard Schema compatible validators in `@Job()` options. Decorated handlers receive validated, transformed payloads, and invalid input fails before handler invocation.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Expose `getProcessingState(name?)` on `MonqueService` for inspecting local worker and instance pause state.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add `MonqueService.getQueueViewSummaries()` for queue counts and local worker activity, pause state, retry settings, and schema presence.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Require a core version that supports `leaseDuration`, so renewable claims and continuous crash recovery can be configured through Ts.ED's `monque` settings.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Support caller-owned MongoDB sessions through `MonqueService.enqueue()`, `enqueueMany()`, and `schedule()` for transactional job submission, including producer-only applications.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Configure retry limits and backoff per job through `@Job()` options. Unspecified values inherit the application's Monque settings.

## 1.13.0

### Minor Changes

- [#535](https://github.com/ueberBrot/monque/pull/535) [`b55958e`](https://github.com/ueberBrot/monque/commit/b55958ebeb500c29bb3b2ec79680a4691e954fd9) - Stop automatic retries by throwing `NonRetryableError` from `@Job` or `@Cron` handlers.
  Import the error from `@monque/core` 1.14.0 or later in your application. Failed jobs remain
  available for inspection and manual retry through `MonqueService`, Management, and Dashboard.

## 1.12.0

### Minor Changes

- [#534](https://github.com/ueberBrot/monque/pull/534) [`eb8f455`](https://github.com/ueberBrot/monque/commit/eb8f455ef4c62c5a13613604a7b44b391d458c2b) - Use `timezone` with `@Cron` and `MonqueService.schedule()` to schedule recurring jobs in
  an IANA timezone. Requires `@monque/core` 1.13.0 or later on every worker; upgrading Ts.ED
  alone does not upgrade the application's core peer dependency.

## 1.11.0

### Minor Changes

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Require MongoDB driver ^7.6.0 instead of ^7.2.0.

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Require @tsed/core, @tsed/di, and optional @tsed/mongoose ^8.38.7 instead of ^8.29.0.

### Patch Changes

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Require @monque/core ^1.10.1 instead of ^1.10.0.

## 1.10.0

### Minor Changes

- [#484](https://github.com/ueberBrot/monque/pull/484) [`b2b0f85`](https://github.com/ueberBrot/monque/commit/b2b0f858d7230952cbd51300a023896564be0a99) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.8.0 → ^1.10.0)

- [#487](https://github.com/ueberBrot/monque/pull/487) [`b760a36`](https://github.com/ueberBrot/monque/commit/b760a36b79048c8911b93da1c971f2f0d140bda6) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.27.0 → ^8.29.0)
  - @monque/tsed: @tsed/di (^8.27.0 → ^8.29.0)
  - @monque/tsed: @tsed/mongoose (^8.27.0 → ^8.29.0)

## 1.9.0

### Minor Changes

- [#427](https://github.com/ueberBrot/monque/pull/427) [`17512e0`](https://github.com/ueberBrot/monque/commit/17512e0b702c8634a105c57318f44929a14d3463) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.7.2 → ^1.8.0)

## 1.8.0

### Minor Changes

- [#389](https://github.com/ueberBrot/monque/pull/389) [`2362195`](https://github.com/ueberBrot/monque/commit/2362195fdedf1c025263ed7434c86277007ebea4) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.26.2 → ^8.27.0)
  - @monque/tsed: @tsed/di (^8.26.2 → ^8.27.0)
  - @monque/tsed: @tsed/mongoose (^8.26.2 → ^8.27.0)

- [#386](https://github.com/ueberBrot/monque/pull/386) [`5a15015`](https://github.com/ueberBrot/monque/commit/5a15015e17348ece53991f0c9bcc2c49bad05c7c) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/core: mongodb (^7.1.1 → ^7.2.0)
  - @monque/tsed: mongodb (^7.1.1 → ^7.2.0)

## 1.7.2

### Patch Changes

- [#361](https://github.com/ueberBrot/monque/pull/361) [`b043581`](https://github.com/ueberBrot/monque/commit/b043581748b0af6fdeb80b7265288345959c32cc) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.26.0 → ^8.26.2)
  - @monque/tsed: @tsed/di (^8.26.0 → ^8.26.2)
  - @monque/tsed: @tsed/mongoose (^8.26.0 → ^8.26.2)

## 1.7.1

### Patch Changes

- [#341](https://github.com/ueberBrot/monque/pull/341) [`3bce14d`](https://github.com/ueberBrot/monque/commit/3bce14dba7c8fdea6bbb6b910c57658f59ec05f3) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.7.1 → ^1.7.2)

## 1.7.0

### Minor Changes

- [#335](https://github.com/ueberBrot/monque/pull/335) [`d7db988`](https://github.com/ueberBrot/monque/commit/d7db988e10ab6105a424cefd87dee2c680bd8692) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.25.4 → ^8.26.0)
  - @monque/tsed: @tsed/di (^8.25.4 → ^8.26.0)
  - @monque/tsed: @tsed/mongoose (^8.25.4 → ^8.26.0)

### Patch Changes

- [#331](https://github.com/ueberBrot/monque/pull/331) [`85f6e3f`](https://github.com/ueberBrot/monque/commit/85f6e3fde8963e5c088f421635dda11e91a38764) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.7.0 → ^1.7.1)

## 1.6.0

### Minor Changes

- [#322](https://github.com/ueberBrot/monque/pull/322) [`7dd21a6`](https://github.com/ueberBrot/monque/commit/7dd21a6cc0f904616fb171ebbf177e8793d93679) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.6.0 → ^1.7.0)

### Patch Changes

- [#300](https://github.com/ueberBrot/monque/pull/300) [`2e309e8`](https://github.com/ueberBrot/monque/commit/2e309e8ad99143d6c2ba36e139848ff98d83571b) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/core: mongodb (^7.1.0 → ^7.1.1)
  - @monque/tsed: mongodb (^7.1.0 → ^7.1.1)

## 1.5.1

### Patch Changes

- [#290](https://github.com/ueberBrot/monque/pull/290) [`cdfaa4b`](https://github.com/ueberBrot/monque/commit/cdfaa4b31489c4b5367f4a1ea364fc91e9715fcf) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.25.2 → ^8.25.4)
  - @monque/tsed: @tsed/di (^8.25.2 → ^8.25.4)
  - @monque/tsed: @tsed/mongoose (^8.25.2 → ^8.25.4)

## 1.5.0

### Minor Changes

- [#246](https://github.com/ueberBrot/monque/pull/246) [`3f1459d`](https://github.com/ueberBrot/monque/commit/3f1459dacce2b4095ff00fc6cfb87e55229a082a) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.5.2 → ^1.6.0)

## 1.4.3

### Patch Changes

- [#238](https://github.com/ueberBrot/monque/pull/238) [`75e781a`](https://github.com/ueberBrot/monque/commit/75e781a088329e1f35e395d3737cf724d72d521e) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.25.1 → ^8.25.2)
  - @monque/tsed: @tsed/di (^8.25.1 → ^8.25.2)
  - @monque/tsed: @tsed/mongoose (^8.25.1 → ^8.25.2)

## 1.4.2

### Patch Changes

- [#229](https://github.com/ueberBrot/monque/pull/229) [`623f622`](https://github.com/ueberBrot/monque/commit/623f622aa0fe8dc61504d4d8d278c5a74fc487a1) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.5.1 → ^1.5.2)

## 1.4.1

### Patch Changes

- [#222](https://github.com/ueberBrot/monque/pull/222) [`2c86bc6`](https://github.com/ueberBrot/monque/commit/2c86bc6fe4585e047570f6e13751cd1404022b20) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.5.0 → ^1.5.1)

## 1.4.0

### Minor Changes

- [#198](https://github.com/ueberBrot/monque/pull/198) [`47b6126`](https://github.com/ueberBrot/monque/commit/47b61264b7127fa8fd3c305b8b204a0e3a4bce6d) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.4.0 → ^1.5.0)

## 1.3.0

### Minor Changes

- [#192](https://github.com/ueberBrot/monque/pull/192) [`2cacd15`](https://github.com/ueberBrot/monque/commit/2cacd15b3be35563a2b7b64848dd0133cc062bca) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Update @monque/core peer dependency form ^1.3.0 to ^1.4.0

## 1.2.0

### Minor Changes

- [#171](https://github.com/ueberBrot/monque/pull/171) [`3ddc358`](https://github.com/ueberBrot/monque/commit/3ddc3588fe89b73f4fe01cbfff5acd2051153a7a) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.2.0 → ^1.3.0)

## 1.1.0

### Minor Changes

- [#163](https://github.com/ueberBrot/monque/pull/163) [`2d542f6`](https://github.com/ueberBrot/monque/commit/2d542f6b78a8ff9b39ec06a7a5217a3bf05f3e02) Thanks [@ueberBrot](https://github.com/ueberBrot)! - mongodb (^7.0.0 → ^7.1.0)

- [#165](https://github.com/ueberBrot/monque/pull/165) [`a9b258e`](https://github.com/ueberBrot/monque/commit/a9b258e3191d96b6e1b5f75a8d99e014fb8d0853) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.24.1 → ^8.25.1)
  - @monque/tsed: @tsed/di (^8.24.1 → ^8.25.1)
  - @monque/tsed: @tsed/mongoose (^8.24.1 → ^8.25.1)

## 1.0.0

### Major Changes

- [#113](https://github.com/ueberBrot/monque/pull/113) [`94a25d0`](https://github.com/ueberBrot/monque/commit/94a25d0f64f394af72c06a5457db5431df996c45) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Rename `@Worker` and `@WorkerController` to `@Job` and `@JobController`.

  This is a breaking change that aligns the terminology with the core package and general job queue conventions.

  - Renamed `@Worker` decorator to `@Job`
  - Renamed `@WorkerController` decorator to `@JobController`
  - Renamed internal metadata types and store keys to use "Job" instead of "Worker" (e.g., `JobStore`, `JobMetadata`)
  - Updated logging and constants to reflect the change
  - Added `disableJobProcessing` option to run Ts.ED instances in producer-only mode. When enabled, the instance can enqueue jobs and manage schedules but will not process any jobs.

### Patch Changes

- Updated dependencies [[`9b7f44f`](https://github.com/ueberBrot/monque/commit/9b7f44f5c1f6b4aa4215e571189cc03cbaa49865)]:
  - @monque/core@1.2.0

## 0.1.0

### Minor Changes

- [#94](https://github.com/ueberBrot/monque/pull/94) [`2ff8c9c`](https://github.com/ueberBrot/monque/commit/2ff8c9c5e699d534ea7dc15229405db3688b961a) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Initial release of @monque/tsed integration with @WorkerController, @Worker, and @Cron decorators.

### Patch Changes

- [#99](https://github.com/ueberBrot/monque/pull/99) [`2624dd0`](https://github.com/ueberBrot/monque/commit/2624dd0895846741bbacb958fa3305aed3013ae1) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @monque/core (^1.1.0 → ^1.1.2)

- [#106](https://github.com/ueberBrot/monque/pull/106) [`aef0361`](https://github.com/ueberBrot/monque/commit/aef0361e4ac2ecb219e8edcd07c462daab116826) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/tsed: @tsed/core (^8.24.0 → ^8.24.1)
  - @monque/tsed: @tsed/di (^8.24.0 → ^8.24.1)
  - @monque/tsed: @tsed/mongoose (^8.24.0 → ^8.24.1)
