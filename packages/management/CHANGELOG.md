# @monque/management

## 2.0.0-next.0

### Major Changes

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `avgProcessingDurationMs` in job counts is now `avgTimeToCompletionMs`, because it includes the time that a job waits. This also applies to responses of the Management API.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `isHealthy()` is now `isRunning()`. It tells whether the scheduler is started and does not ask MongoDB. The health response of the Management API contains `scheduler.running` instead of `scheduler.healthy`.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - Bulk actions select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`. This also applies to requests to the Management API. All methods with a filter now throw an `InvalidJobQueryError` for an unknown key or a filter that is not a plain object, and bulk actions also for a key without a value, instead of matching every job.

- [#741](https://github.com/ueberBrot/monque/pull/741) [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902) - `isRunning()`, `getProcessingState()`, `pause()` and `resume()` of a scheduler facade can now return a promise. If you call them on a value of type `ManagementMonque`, await the result.

- [#741](https://github.com/ueberBrot/monque/pull/741) [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902) - The API schemas, their types and `managementContract` are now exported only from `@monque/management/contract`. Change imports of them from `@monque/management` to that path.

- [#741](https://github.com/ueberBrot/monque/pull/741) [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902) - `@monque/management` no longer exports the functions that start with `createNative` or the Effect option types. Use `createManagementEffectHandler` or `createManagementEffectLayer`, and import `ManagementEffects` and `ManagementEffectOptions` from `@monque/management-effect`.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - The bulk actions `cancel`, `retry` and `delete` now reject an empty selector with status 400 instead of changing every job. JSON leaves out a filter without a value, so `deleteJobs({ name: undefined })` deleted every job. To change the jobs of every name, send a `status` or a date.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - A custom scheduler facade must implement `getJobSummariesWithCursor()`. A `Monque` instance needs no change.

- [#749](https://github.com/ueberBrot/monque/pull/749) [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4) - `worker.maxRetries` in the queue views of the Management API is now `worker.maxAttempts`.

- [#753](https://github.com/ueberBrot/monque/pull/753) [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18) - In `CapabilityActionsDtoSchema`, `setJobPriority`, `pause` and `resume` are required now. The API always returns them. If you validate or create this response yourself, add them.

- [#773](https://github.com/ueberBrot/monque/pull/773) [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f) - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` are now required for each worker in the queue views. If you pass your own scheduler object to the Management API, return all five, otherwise the request fails with status 500.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - All Monque packages now share one version and require each other at that version or later. Upgrade them together.

### Minor Changes

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - Add the `allowedHosts` option, which rejects requests to other host names with `403`. Without it, a website can reach a Management API without authentication on `localhost` or in an internal network from the browser of a visitor (DNS rebinding).

- [#782](https://github.com/ueberBrot/monque/pull/782) [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b) - `isDefinedError()` and `safe()` of oRPC recognize an error of the API if `managementContract` declares its code. An error that is not an `ORPCError`, for example one that a hook throws, still arrives as an `INTERNAL_SERVER_ERROR` that is not defined.

  The contract no longer gives these errors a `data` type of `{ error: string }`, because the API itself never sent it. Read `error.message` instead. The HTTP error body `{ "error": "Message" }` does not change.

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - Add the `serializeText` option, which changes or removes `failureReason` and `uniqueKey` before the API returns a job. Set it if you hide payloads, because an error message or a unique key can repeat a value of the payload.

- [#741](https://github.com/ueberBrot/monque/pull/741) [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902) - `@monque/management` and the Express packages no longer install `effect`. An Express application with the Dashboard installs much less.

### Patch Changes

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - `deleteJob(id, { status })` deletes a job only if it still has this status, and fails with a `JobStateError` otherwise. The Management API uses it, so it answers `409` if the status of a job changes while `authorize` decides about its deletion. If you pass your own facade to the Management API, its `deleteJob` must pass the second argument on.

- [#785](https://github.com/ueberBrot/monque/pull/785) [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e) - "Go to definition" on a type now opens the TypeScript source in the package instead of the generated declaration file.

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - The result of an action on one job contains no payload, failure reason or unique key if `authorize` denies `read`. Before, a user who could only run actions received them.

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - A job without a payload or with a date outside the years 0 to 9999 no longer makes the job list fail with status 500. The API returns `null` for the payload and the closest date in this range. If JavaScript cannot represent the date, it returns the last date of the year 9999.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - List the errors of a selected-jobs action in the order of the requested job IDs.

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - The Management API no longer answers paths that a URL changes, that contain escapes or that end with a slash, for example `/api/v1/health/../jobs`, `/api/v1/%6Aobs` or `/api/v1/jobs/`. Such a path could pass a rule of your application or proxy that protects `/api/v1/jobs`.

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - `createManagementExpressRouter()` keeps options that a class instance inherits. Before, it ignored them without a warning, so an `authorize` method of a class was never called, and in all adapters a serializer that is a method lost its `this`. The same applied to a `serverUrl` method of `openApi`.

- [#797](https://github.com/ueberBrot/monque/pull/797) [`9a04acd`](https://github.com/ueberBrot/monque/commit/9a04acd56cfcbdf50490b324a54c3ee487a814da) - The handlers of `createManagementSurface()` read a `prefix` that a class instance has as a getter. Before, no request matched with it.

- [#782](https://github.com/ueberBrot/monque/pull/782) [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b) - If a request has no `managementContext`, the Management API also answers `500` when `serializePayloadByJobName` contains only properties that are not enumerable. Before, it called such a serializer without a context.

- [#782](https://github.com/ueberBrot/monque/pull/782) [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b) - A stored job without a `createdAt`, `updatedAt` or `nextRunAt` has the first possible date, `0000-01-01T00:00:00.000Z`, in the Management API. Before, every request that returned this job failed with a `500`.

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - An action on a job that does not exist calls `authorize` without `job` before the API answers `404`. Before, a user without the permission got `404` instead of `403` and learned that the job does not exist.

- [#779](https://github.com/ueberBrot/monque/pull/779) [`9fa28d3`](https://github.com/ueberBrot/monque/commit/9fa28d30a24eaa727fd13c08a51b3ce7c32e5348) - The Management API throws a `TypeError` at the start if `authorize`, `readOnly`, `allowedHosts` or a serializer option is `null`. Before, it treated `null` as a missing option, so `authorize: null` could allow every action.

- [#782](https://github.com/ueberBrot/monque/pull/782) [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b) - The OpenAPI document lists the errors of every route. Before, most read routes listed none, `413` was missing for the actions, and two routes listed a `409` that they never return.

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - The Management API answers `409` if the status of a job changes while `authorize` decides about its retry. If you pass your own facade to the Management API, its `retryJob` must pass the second argument on.

- [#767](https://github.com/ueberBrot/monque/pull/767) [`1f416e8`](https://github.com/ueberBrot/monque/commit/1f416e8bfe98284350680023f24afbc41e25cf67) - `trustedOrigins` throws a `TypeError` for an origin with a wildcard, such as `https://*.example.com`. It never matched a request. List the origin of each subdomain instead.
- Updated dependencies [[`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`9a04acd`](https://github.com/ueberBrot/monque/commit/9a04acd56cfcbdf50490b324a54c3ee487a814da), [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`68fa71c`](https://github.com/ueberBrot/monque/commit/68fa71c270233b19a4650bda730da031c87a16fb), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446), [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`13b84ca`](https://github.com/ueberBrot/monque/commit/13b84ca3b4085506c2b2364aad48bc0e893c9795), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`c5e6bce`](https://github.com/ueberBrot/monque/commit/c5e6bce9e790fd066c682e27a09b4e0ecd69fe35), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`be962a4`](https://github.com/ueberBrot/monque/commit/be962a418ccfbecc8f7f27931c50dc1d0d0f354e), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18), [`53784d2`](https://github.com/ueberBrot/monque/commit/53784d2543ef57bb69a0b4d0e835fe6a2945ff44), [`d6b402e`](https://github.com/ueberBrot/monque/commit/d6b402e7466b59c595263331954cee7d2a2ee81d), [`ab9ee7d`](https://github.com/ueberBrot/monque/commit/ab9ee7d241200adbbb2d5a82e6048d2c254fd917), [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2), [`96fa2dd`](https://github.com/ueberBrot/monque/commit/96fa2ddc22f15a888622d14513ef49ff3367b947), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`27ef637`](https://github.com/ueberBrot/monque/commit/27ef637e67f39fab5b5edc932436daa15961d808), [`4789765`](https://github.com/ueberBrot/monque/commit/4789765c65cbe0d63fe4ccb450e14cd94a183093), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`43cc92e`](https://github.com/ueberBrot/monque/commit/43cc92e765df2b2e3ae9b1290e639156a5e10ac8), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283)]:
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
