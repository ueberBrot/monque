# @monque/management-effect

## 2.0.0-next.1

### Major Changes

- [#813](https://github.com/ueberBrot/monque/pull/813) [`0aa5ff5`](https://github.com/ueberBrot/monque/commit/0aa5ff5f629e4082c2bd95ab8daf6bd5afb1a507) - The Management API throws a `TypeError` for removed options. `2.0.0-next.0` ignored them without a warning.

  - `@monque/management` rejects `prefix` in the options of a request, and `@monque/management-effect` in its options. The ignored option put the API at the root, where a rule for the old path did not protect it.
  - `@monque/management-effect` and `@monque/management-express` reject `context`.

## 2.0.0-next.0

### Major Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - The Management API uses the new names of `@monque/core`. If you wrote your own client, change it. If your `authorize` hook reads the dates of a bulk request in `selector`, change it too. Otherwise it no longer finds them.

  - Bulk requests select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`.
  - A bulk request with an empty selector gets status `400`. Before, it changed every job. JSON leaves out a filter without a value, so `deleteJobs({ name: undefined })` deleted every job. To change the jobs of every name, send a `status` or a date.
  - `avgProcessingDurationMs` in the counts is now `avgTimeToCompletionMs`.
  - `scheduler.healthy` in the health response is now `scheduler.running`.
  - `worker.maxRetries` in the queue views is now `worker.maxAttempts`, and every field of `worker` is always there.
  - `setJobPriority`, `pause` and `resume` are always in the `actions` of the capabilities. `CapabilityActionsDtoSchema` requires them.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `createManagementEffectLayer` replaces `createManagementEffectRoutes`. The `prefix` option is now `basePath`. An old `prefix` is ignored, and the API is then at the root, where a rule for the old path does not protect it.

  - Install `effect` 4.2.1 or a later 4.2 release in your application. It is now a peer dependency, so the package uses the same copy as your application. With `@effect/opentelemetry`, you also need OpenTelemetry SDK 3.
  - The hooks can use the services of the request, so the `context` option is gone. Get the user from the service that your middleware provides.
  - Pass the scheduler of `@monque/effect` as `monque`. It replaces `monque.effects` of `@monque/core` 1.x.
  - If you pass your own object, rename `isHealthy` to `isRunning` and `getJobsWithCursor()` to `listJobs()`, and add `listJobSummaries()`. The bulk methods receive `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`. Return `priority` in each job. If you return `avgProcessingDurationMs` in the counts, rename it to `avgTimeToCompletionMs`. Return `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` for each worker. `maxAttempts` replaces `maxRetries` and is at least 1. Use the second argument of `retryJob()` and `deleteJob()`, which contains the status that the job must still have.
  - The Effects of your own object cannot use services of the request. Provide its services when you create it.
  - Import `ManagementEffects` from this package instead of `@monque/management`, and remove its type parameter. `ManagementEffectOptions` replaces `NativeManagementOptions` of `@monque/management`.
  - `ManagementEffectOptions`, `createManagementEffectHandler` and `createManagementEffectLayer` have one type parameter, the services of the hooks.
  - A `POST` request to the OpenAPI document gets `404` instead of `405`.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Throw a `ManagementError` in `authorize` or a serializer to choose the status and the message for the client, for example `new ManagementError(401, "Sign in first")`. The client now receives `500` for an `ORPCError`. In an Effect hook, use `Effect.fail(new ManagementError(401, "Sign in first"))`.

  - If a request fails with `500`, `@monque/management` and `@monque/management-express` write the error to the console. Before, the cause was lost. Use their new option `onError` for your own logger. `@monque/management-effect` logs the error with `Effect.logError`.
  - The contract and the OpenAPI document list the errors of every route. `isDefinedError()` and `safe()` of oRPC recognize the errors of the contract. An error that is not a `ManagementError`, for example a database error, arrives as an `INTERNAL_SERVER_ERROR` that is not defined.
  - The contract no longer gives errors a `data` type, because the API never sent this data. Read `error.message` instead. The HTTP error body `{ "error": "Message" }` does not change.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - All Monque packages now have the same version, so upgrade them together. The [upgrade guide](https://ueberBrot.github.io/monque/getting-started/upgrade-to-2/) describes each step.

  - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.
  - `import` and `require()` now load the same copy of each package in Node.js. Before, an application that used both had two copies. An `instanceof` check then failed for an error of the other copy, and a job that failed with its `NonRetryableError` ran again.
  - The exports of a module that you load with `require()` are read-only, so a test cannot replace them.

### Minor Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - The Management API checks more requests and can hide more data.

  - Set the new option `allowedHosts` to reject requests to other host names with `403`. Without it, a website can reach an API without authentication on `localhost` or in an internal network from the browser of a visitor (DNS rebinding).
  - Set the new option `serializeText` to change or remove `failureReason` and `uniqueKey` before the API returns a job. Use it if you hide payloads, because these texts can repeat a value of the payload.
  - If `authorize` denies `read`, the result of an action contains no payload, failure reason or unique key.
  - An action on a missing job calls `authorize` without `job` before the API answers `404`. Before, a user without the permission learned that the job does not exist.
  - The API throws a `TypeError` at the start if `authorize`, `readOnly`, `allowedHosts` or a serializer option is `null`. Before, `authorize: null` allowed every action in `@monque/management-effect`.
  - `trustedOrigins` throws a `TypeError` for an origin with a wildcard, such as `https://*.example.com`, because it never matched a request. List each subdomain instead.
  - The Express router and the Effect handler answer a request with an invalid `Host` header with `400`.

### Patch Changes

- [#785](https://github.com/ueberBrot/monque/pull/785) [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e) - "Go to definition" on a type now opens the TypeScript source in the package instead of the generated declaration file.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - The Management API no longer answers paths that contain escapes or end with a slash, for example `/api/v1/%6Aobs`. `@monque/management-effect` also rejects paths that a URL changes, for example `/api/v1/health/../jobs`. Such a path could pass a rule of your application or proxy that protects `/api/v1/jobs`.

  A serializer that is a method of a class keeps its `this`.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - A job without a payload or without a valid date no longer makes the job list fail with status `500`. The API returns `null` for the payload, and dates between the years 0 and 9999. A missing `createdAt`, `updatedAt` or `nextRunAt` becomes `0000-01-01T00:00:00.000Z`. A date that JavaScript cannot represent becomes the end of the year 9999.

  The errors of an action on selected jobs have the order of the job IDs in the request.

- Updated dependencies [[`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`329df09`](https://github.com/ueberBrot/monque/commit/329df09dec1ad36c1a00153d3d8f4cfab8eff1ac), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`23c90ae`](https://github.com/ueberBrot/monque/commit/23c90ae67d9497f07bef2648e0dd997ab5abc299), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d)]:
  - @monque/core@2.0.0-next.0
  - @monque/management@2.0.0-next.0

## 0.2.0

### Minor Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - You can use the adapter with Management 0.12.x or 0.13.x.

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - If your application imports Effect, install Effect 4.2.1 or a later 4.2.x release.

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Update runtime dependencies.

## 0.1.0

### Minor Changes

- [#696](https://github.com/ueberBrot/monque/pull/696) [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639) - Initial release of `@monque/management-effect`: Effect HTTP routes for the Management API.
