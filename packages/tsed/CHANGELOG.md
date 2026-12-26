# @monque/tsed

## 2.0.0-next.0

### Major Changes

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `avgProcessingDurationMs` in job counts is now `avgTimeToCompletionMs`, because it includes the time that a job waits. This also applies to responses of the Management API.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - The `workerConcurrency` option is now `defaultWorkerConcurrency`. The deprecated `defaultConcurrency` and `maxConcurrency` are gone, use `defaultWorkerConcurrency` and `instanceConcurrency`. 2.0 ignores the old names without a warning.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `isHealthy()` is now `isRunning()`. It tells whether the scheduler is started and does not ask MongoDB. The health response of the Management API contains `scheduler.running` instead of `scheduler.healthy`.

- [#752](https://github.com/ueberBrot/monque/pull/752) [`c5e6bce`](https://github.com/ueberBrot/monque/commit/c5e6bce9e790fd066c682e27a09b4e0ecd69fe35) - A listener that throws no longer makes a scheduler method reject. The other listeners still run, and the `scheduler:error` event reports the error, also if the promise of an async listener rejects. Without a listener for `scheduler:error`, it becomes an uncaught exception.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `maxRetries` is now `maxAttempts`, because it always counted the first attempt too. Keep your value, but replace `0` with `1`. 2.0 ignores the old name.

- [#732](https://github.com/ueberBrot/monque/pull/732) [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0) - Remove the `lockTimeout`, `heartbeatInterval` and `recoverStaleJobs` options. Use `leaseDuration` instead: the heartbeat runs every tenth of it, but at least every 30 seconds, and every instance recovers expired leases.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - The `job:error` event is now `scheduler:error`. It reports errors of the scheduler, and failed jobs still emit `job:fail`.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - A scheduler that is not initialized, is disposed or has the `schedulerInstanceId` of another active scheduler throws a `SchedulerStateError` instead of a `ConnectionError`.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - Bulk actions select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`. This also applies to requests to the Management API. All methods with a filter now throw an `InvalidJobQueryError` for an unknown key or a filter that is not a plain object, and bulk actions also for a key without a value, instead of matching every job.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - The `statsCacheTtlMs` option is now `statsCacheTtl`, like the other options in milliseconds. 2.0 ignores the old name.

- [#773](https://github.com/ueberBrot/monque/pull/773) [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f) - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - All Monque packages now share one version and require each other at that version or later. Upgrade them together.

- [#734](https://github.com/ueberBrot/monque/pull/734) [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084) - Job methods receive `{ signal }` as a second argument, so they can end long work when the application shuts down. If a job method already has an optional second parameter, remove it.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `MonqueModule` throws a `MonqueError` instead of a `ConnectionError` if it cannot resolve the database of its configuration.

- [#742](https://github.com/ueberBrot/monque/pull/742) [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53) - `JobDecoratorOptions` is now an alias of the `WorkerOptions` of core, so you can no longer add properties to it with declaration merging. Use the handler or its class for your own metadata.

- [#760](https://github.com/ueberBrot/monque/pull/760) [`61b5476`](https://github.com/ueberBrot/monque/commit/61b5476020281ebab52f9e4e9a67ba214144102e) - The application does not start if its `mongodb` package and the driver of Mongoose have different major versions. Before, it started, and calls such as `getJob()` and `cancelJob()` failed later. Install the major version that Mongoose uses.

- [#744](https://github.com/ueberBrot/monque/pull/744) [`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270) - `MonqueService.getJob()` returns `null` for an invalid ID, like `Monque.getJob()`. It threw a `MonqueError` before: check for `null` instead of catching the error.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - Remove `MonqueService.getJobs()`. Use `getJobsWithCursor()` instead.

- [#742](https://github.com/ueberBrot/monque/pull/742) [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53) - The internal helpers `buildJobName`, `collectJobMetadata`, `getJobToken`, `resolveDatabase` and `validateDatabaseConfig`, the types `CollectedJobMetadata`, `InjectorFn` and `ProviderType`, and `ProviderTypes.CRON` are no longer exported. Remove these imports: `MonqueModule` finds decorated jobs and resolves the database from its configuration.

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - The `DIContext` of a job no longer contains the key `MONQUE_JOB`. The job is the first argument of the job method, so pass it on instead of calling `context().get("MONQUE_JOB")`.

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - `JobStore` no longer has the field `type`. It was always `"controller"`, so remove the code that reads it.

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - The protected method `registerJobs()` of `MonqueModule` takes the `Monque` instance as its argument. If a subclass calls or overrides it, use `registerJobs(monque)`.

- [#760](https://github.com/ueberBrot/monque/pull/760) [`61b5476`](https://github.com/ueberBrot/monque/commit/61b5476020281ebab52f9e4e9a67ba214144102e) - Jobs start in the `$afterInit` hook, when the `$onInit` hooks of all providers are finished. If you call `injector().load()` yourself, without a Ts.ED platform, run `await $asyncEmit("$afterInit")` after it. Otherwise no job runs.

### Minor Changes

- [#751](https://github.com/ueberBrot/monque/pull/751) [`68fa71c`](https://github.com/ueberBrot/monque/commit/68fa71c270233b19a4650bda730da031c87a16fb) - `defineJob()` connects a job name with the type or the schema of its payload. Pass the definition instead of the name to `register()`, `enqueue()`, `enqueueMany()`, `now()`, `schedule()` and the `@Job` decorator of Ts.ED, and TypeScript checks the payload everywhere. The schema of a definition belongs in `defineJob()`. TypeScript rejects a `schema` in the options of `register()` or `@Job` next to a definition.

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - `deleteJob(id, { status })` deletes a job only if it still has this status, and fails with a `JobStateError` otherwise. The Management API uses it, so it answers `409` if the status of a job changes while `authorize` decides about its deletion. If you pass your own facade to the Management API, its `deleteJob` must pass the second argument on.

- [#775](https://github.com/ueberBrot/monque/pull/775) [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2) - `retryJob(id, { status })` retries a job only if it still has this status, and fails with a `JobStateError` otherwise.

- [#742](https://github.com/ueberBrot/monque/pull/742) [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53) - `@Cron` accepts worker options such as `concurrency`, `maxAttempts` and `schema`, next to the schedule options.

### Patch Changes

- [#760](https://github.com/ueberBrot/monque/pull/760) [`61b5476`](https://github.com/ueberBrot/monque/commit/61b5476020281ebab52f9e4e9a67ba214144102e) - An error in the `$onDestroy` hook of a request-scoped provider no longer changes the result of a job. `MonqueModule` logs it as `MONQUE_JOB_CLEANUP_ERROR`. Before, a job that succeeded or threw a `NonRetryableError` ran again.

- [#760](https://github.com/ueberBrot/monque/pull/760) [`61b5476`](https://github.com/ueberBrot/monque/commit/61b5476020281ebab52f9e4e9a67ba214144102e) - Each job now runs in its own `DIContext`, also when an HTTP request or another job adds it. Before, `context()` and `inject()` in a job could return the context and the request-scoped services of a request, even of another user.

- [#742](https://github.com/ueberBrot/monque/pull/742) [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53) - `dbToken` can point to an open Mongoose connection. Startup failed before.

- [#744](https://github.com/ueberBrot/monque/pull/744) [`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270) - `dbToken` accepts the classes `MongooseService` and `Connection` without a type assertion.

- [#760](https://github.com/ueberBrot/monque/pull/760) [`61b5476`](https://github.com/ueberBrot/monque/commit/61b5476020281ebab52f9e4e9a67ba214144102e) - A job controller with the scope `ProviderScope.REQUEST` can inject `DIContext`. The application did not start before, because `MonqueModule` also created an instance of the controller without a job.

- [#742](https://github.com/ueberBrot/monque/pull/742) [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53) - Errors about a `dbToken` that does not resolve to a database now show the name of a class token instead of its source code.
- Updated dependencies [[`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`9a04acd`](https://github.com/ueberBrot/monque/commit/9a04acd56cfcbdf50490b324a54c3ee487a814da), [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`68fa71c`](https://github.com/ueberBrot/monque/commit/68fa71c270233b19a4650bda730da031c87a16fb), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446), [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`13b84ca`](https://github.com/ueberBrot/monque/commit/13b84ca3b4085506c2b2364aad48bc0e893c9795), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`c5e6bce`](https://github.com/ueberBrot/monque/commit/c5e6bce9e790fd066c682e27a09b4e0ecd69fe35), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`be962a4`](https://github.com/ueberBrot/monque/commit/be962a418ccfbecc8f7f27931c50dc1d0d0f354e), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18), [`53784d2`](https://github.com/ueberBrot/monque/commit/53784d2543ef57bb69a0b4d0e835fe6a2945ff44), [`d6b402e`](https://github.com/ueberBrot/monque/commit/d6b402e7466b59c595263331954cee7d2a2ee81d), [`ab9ee7d`](https://github.com/ueberBrot/monque/commit/ab9ee7d241200adbbb2d5a82e6048d2c254fd917), [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2), [`96fa2dd`](https://github.com/ueberBrot/monque/commit/96fa2ddc22f15a888622d14513ef49ff3367b947), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`27ef637`](https://github.com/ueberBrot/monque/commit/27ef637e67f39fab5b5edc932436daa15961d808), [`4789765`](https://github.com/ueberBrot/monque/commit/4789765c65cbe0d63fe4ccb450e14cd94a183093), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`43cc92e`](https://github.com/ueberBrot/monque/commit/43cc92e765df2b2e3ae9b1290e639156a5e10ac8), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283)]:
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
