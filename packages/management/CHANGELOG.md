# @monque/management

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

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - If you pass your own scheduler object instead of a `Monque` instance, change it. A `Monque` instance needs no change.

  - Rename `getJobsWithCursor()` to `listJobs()` and `isHealthy()` to `isRunning()`, and add `listJobSummaries()`.
  - Read `createdBefore` and `createdAfter` in the bulk methods instead of `olderThan` and `newerThan`. Otherwise they ignore the date and select too many jobs.
  - Return `priority` in each job. If you return `avgProcessingDurationMs` in the counts, rename it to `avgTimeToCompletionMs`.
  - Pass on the second argument of `retryJob()` and `deleteJob()`. It contains the status that the job must still have. The API answers `409` if the status changed while `authorize` decided.
  - Return `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` for each worker in the queue views. `maxAttempts` replaces `maxRetries` and is at least 1. Otherwise the request fails with status `500`.
  - `isRunning()`, `getProcessingState()`, `pause()` and `resume()` can return a promise. If you call them on a value of type `ManagementMonque`, await the result.
  - `@monque/management` exports the types `ManagementCursorOptions` and `ManagementJobSelector` for the arguments.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Throw a `ManagementError` in `authorize` or a serializer to choose the status and the message for the client, for example `new ManagementError(401, "Sign in first")`. The client now receives `500` for an `ORPCError`. In an Effect hook, use `Effect.fail(new ManagementError(401, "Sign in first"))`.

  - If a request fails with `500`, `@monque/management` and `@monque/management-express` write the error to the console. Before, the cause was lost. Use their new option `onError` for your own logger. `@monque/management-effect` logs the error with `Effect.logError`.
  - The contract and the OpenAPI document list the errors of every route. `isDefinedError()` and `safe()` of oRPC recognize the errors of the contract. An error that is not a `ManagementError`, for example a database error, arrives as an `INTERNAL_SERVER_ERROR` that is not defined.
  - The contract no longer gives errors a `data` type, because the API never sent this data. Read `error.message` instead. The HTTP error body `{ "error": "Message" }` does not change.

- [#805](https://github.com/ueberBrot/monque/pull/805) [`23c90ae`](https://github.com/ueberBrot/monque/commit/23c90ae67d9497f07bef2648e0dd997ab5abc299) - `createManagementHandler()` replaces `createManagementSurface()`, `createManagementRouter()` and `generateManagementOpenApiDocument()`. It returns one function that takes a `Request` and answers the HTTP API, the RPC API and the OpenAPI document.

  - The options contain the `basePath`. TypeScript requires the `context` of each request if your hooks need one.
  - Import the API schemas, their types and `managementContract` from `@monque/management/contract`.
  - `@monque/management` no longer installs `effect`. The functions that start with `createNative` are gone. For Effect, use `@monque/management-effect`.
  - The types `ManagementRouter`, `ManagementSurface` and `ManagementOpenApiContext` are gone. Use `ManagementHandler` and `ManagementRequestOptions`. The types of the main entry no longer contain types of oRPC.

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

- Updated dependencies [[`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`329df09`](https://github.com/ueberBrot/monque/commit/329df09dec1ad36c1a00153d3d8f4cfab8eff1ac), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d)]:
  - @monque/core@2.0.0-next.0

## 0.13.0

### Minor Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - If your application imports Effect, install Effect 4.2.1 or a later 4.2.x release.

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Update runtime dependencies.

## 0.12.0

### Minor Changes

- [#713](https://github.com/ueberBrot/monque/pull/713) [`fddbfdf`](https://github.com/ueberBrot/monque/commit/fddbfdfcd67615a69f0c3403d240f1e386616e51) - Management now uses oRPC 2.0.0-beta.51. If you use oRPC directly, install the matching beta and update any affected imports and types for oRPC v2.

- [#696](https://github.com/ueberBrot/monque/pull/696) [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639) - Serve protected RPC at `/rpc` beneath the Management mount. The Express adapter requires `@monque/management` >=0.12.0 <0.13.0.

- [#696](https://github.com/ueberBrot/monque/pull/696) [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639) - Expose native Effect operations and router composition with authorization and serialization hooks. Hosts supply services and request scopes.

## 0.11.1

### Patch Changes

- [#668](https://github.com/ueberBrot/monque/pull/668) [`295f8a2`](https://github.com/ueberBrot/monque/commit/295f8a2061298a198a070b03137d472c2820c406) - Support MongoDB Node.js drivers `^6.22.0 || ^7.8.0`. These minimum versions include the connection-pool timeout security fix.

## 0.11.0

### Minor Changes

- [#639](https://github.com/ueberBrot/monque/pull/639) [`6079d77`](https://github.com/ueberBrot/monque/commit/6079d77eefee84e25f06d9a2de4e00a24720c4e3) - Update runtime dependencies.

## 0.10.0

### Minor Changes

- [#610](https://github.com/ueberBrot/monque/pull/610) [`d437929`](https://github.com/ueberBrot/monque/commit/d4379297baf08da0e5e81158e23ecd50cbc6d93b) - Update oRPC to 1.16.1 and Zod to 4.6.7.

### Patch Changes

- [#611](https://github.com/ueberBrot/monque/pull/611) [`a13c140`](https://github.com/ueberBrot/monque/commit/a13c1401d8996098879c0daafbc046e543d9be7c) - Update Effect to 4.0.6 to pick up fixes for retained callback state and fiber resource cleanup.

## 0.9.0

### Minor Changes

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Set one priority for up to 100 explicitly selected pending Jobs through the selected-action endpoint, with per-Job errors.

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Include Job priority in list, summary, and detail responses and their OpenAPI schemas.

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Add an authorized priority action for pending Jobs, with capability discovery and read-only enforcement.

## 0.8.0

### Minor Changes

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Migrate management operations and OpenAPI generation to the Effect v4 runtime while preserving the public JavaScript API and HTTP contract.

### Patch Changes

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Simplify internal concurrent result collection while preserving early failures and continued execution of already-started operations.

- [#587](https://github.com/ueberBrot/monque/pull/587) [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b) - Share in-flight OpenAPI document generation across concurrent requests.

## 0.7.0

### Minor Changes

- [#567](https://github.com/ueberBrot/monque/pull/567) [`4f066c2`](https://github.com/ueberBrot/monque/commit/4f066c234d95a32890d232c1232b71ba67de340d) - Bound future wakeup memory during repeated rescheduling while preserving nearby scheduled runs and polling for later jobs.

- [#562](https://github.com/ueberBrot/monque/pull/562) [`70538f4`](https://github.com/ueberBrot/monque/commit/70538f45465e018717d1adaec8bc4533c7acbc28) - Update dependencies.

- [#572](https://github.com/ueberBrot/monque/pull/572) [`d9c9642`](https://github.com/ueberBrot/monque/commit/d9c96422dafe290c1f50d345d9f006a71425c371) - Update mongodb from ^7.6.0 to ^7.7.0.

### Patch Changes

- [#570](https://github.com/ueberBrot/monque/pull/570) [`d6ea22c`](https://github.com/ueberBrot/monque/commit/d6ea22c17b795d393316f1a4ff725b1ba6292fea) - Reject Management and Express request bodies over 64 KiB before job access, with a configurable `maxBodySize` limit.

- [#566](https://github.com/ueberBrot/monque/pull/566) [`d409afa`](https://github.com/ueberBrot/monque/commit/d409afa68790f5e66e94bbef7c1894c3924e34a4) - Reject browser mutations from untrusted origins. Configure `trustedOrigins` for cross-origin Dashboards; same-origin browsers and originless server clients remain supported.

## 0.6.0

### Minor Changes

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Require `@monque/core` 1.15 or later for worker policies and renewable lease metadata.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Expose renewable claim deadlines as `leaseExpiresAt` in job details, listings, and action responses. The field is omitted for jobs without a renewable claim.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add authorized pause controls for the attached scheduler or a job name. Requests identify the intended scheduler, honor read-only mode, and leave running jobs uninterrupted.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add an authorized processing-state endpoint that reports the attached scheduler identity and local pause state.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Add authorized resume controls for the attached scheduler or a job name. Resuming the whole instance preserves individually paused workers.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Allow capability queries to specify a job name and authorize processing controls against the attached scheduler identity, so clients can show permissions for an individual worker.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Include effective local worker pause state in queue view responses. Custom scheduler facades may omit unavailable state.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Include effective local worker retry limits and backoff settings in queue view responses and their OpenAPI contract.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Include Standard Schema validator presence in queue view responses without serializing validator functions.

## 0.5.0

### Minor Changes

- [#534](https://github.com/ueberBrot/monque/pull/534) [`eb8f455`](https://github.com/ueberBrot/monque/commit/eb8f455ef4c62c5a13613604a7b44b391d458c2b) - Include a recurring job's configured `timezone` in job detail, list, summary, and action
  responses, and describe the optional field in OpenAPI. Jobs without an explicit timezone
  continue to omit the field.

## 0.4.1

### Patch Changes

- [#525](https://github.com/ueberBrot/monque/pull/525) [`3fb1233`](https://github.com/ueberBrot/monque/commit/3fb1233231c636680eda4628007432df125934e2) - Return HTTP 400 for empty Job Name filters in listings, statistics, Queue Views,
  and bulk actions. Omit the name filter to include all Job Names.

## 0.4.0

### Minor Changes

- [#522](https://github.com/ueberBrot/monque/pull/522) [`75b43f4`](https://github.com/ueberBrot/monque/commit/75b43f4802587c8d32188d712c0750b6b5333571) - - Add `view=summary` to job listings to skip payload serialization and return `payload: null`. Full payloads remain the default.
  - Add `POST /api/v1/jobs/actions/selected` to cancel, retry, reschedule, or delete up to 100 selected job IDs, with per-job authorization and individual failure details. Authorization callbacks receive the selected `ids`. Selected actions keep progressing when individual jobs are slow.
  - Add an optional exact `name` filter to `GET /api/v1/queue-views` to retrieve summaries for a single Queue View. Requests without a filter continue to return all Queue Views.
  - Add `parallelCapabilityChecks` to run independent authorization checks concurrently; sequential checks remain the default.
  - Fix job responses when optional heartbeat intervals, recurring schedules, or unique keys are stored as `null` in MongoDB. These fields are omitted from responses so affected jobs load correctly.
  - Require `@monque/core` 1.12.0 or newer within version 1 so job details and actions can look up jobs by string ID. Upgrade core alongside Management.

## 0.3.1

### Patch Changes

- [#520](https://github.com/ueberBrot/monque/pull/520) [`c6d3f36`](https://github.com/ueberBrot/monque/commit/c6d3f3680b7af1cebcfc2c461bcfd1c693c777ab) - Only use explicitly defined per-job payload serializers. This prevents job names such as `constructor` from bypassing payload redaction and exposing raw job data or request context in management responses.

## 0.3.0

### Minor Changes

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Require MongoDB driver ^7.6.0 instead of ^7.2.0.

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Update @orpc/contract, @orpc/openapi, @orpc/server, and @orpc/zod from 1.14.4 to 1.15.1.

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Update Zod from 4.4.3 to 4.6.5.

## 0.2.2

### Patch Changes

- [#494](https://github.com/ueberBrot/monque/pull/494) [`e5076bf`](https://github.com/ueberBrot/monque/commit/e5076bf6df19abc06e7861a5f27c28bfd8f7cb8d) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/management-express: @monque/core (^1.10.0 → ^1.10.1)
  - @monque/management: @monque/core (^1.10.0 → ^1.10.1)

## 0.2.1

### Patch Changes

- [#481](https://github.com/ueberBrot/monque/pull/481) [`0a28767`](https://github.com/ueberBrot/monque/commit/0a287672e9813dfa78bdab5f0193a7800600238a) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/management: @orpc/contract (^1.14.2 → ^1.14.4)
  - @monque/management: @orpc/openapi (^1.14.2 → ^1.14.4)
  - @monque/management: @orpc/server (^1.14.2 → ^1.14.4)
  - @monque/management: @orpc/zod (^1.14.2 → ^1.14.4)

## 0.2.0

### Minor Changes

- [#476](https://github.com/ueberBrot/monque/pull/476) [`67fa0f3`](https://github.com/ueberBrot/monque/commit/67fa0f36f1fef7eb3b6e9b0b257c92e9043979f9) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add browser-safe management contract exports for dashboard clients.

## 0.1.0

### Minor Changes

- [#429](https://github.com/ueberBrot/monque/pull/429) [`161b1f0`](https://github.com/ueberBrot/monque/commit/161b1f00bc89886d182d0306ce666003ddf56910) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Release the framework-neutral Management package with scheduler health, capability
  introspection, queue views, job inspection, single and bulk Job actions, OpenAPI
  document generation, DTO schemas, and adapter-facing TypeScript contracts.
