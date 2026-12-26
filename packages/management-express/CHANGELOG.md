# @monque/management-express

## 2.0.0-next.0

### Major Changes

- [#773](https://github.com/ueberBrot/monque/pull/773) [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f) - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` are now required for each worker in the queue views. If you pass your own scheduler object to the Management API, return all five, otherwise the request fails with status 500.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - All Monque packages now share one version and require each other at that version or later. Upgrade them together.

### Minor Changes

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - Add the `allowedHosts` option, which rejects requests to other host names with `403`. Without it, a website can reach a Management API without authentication on `localhost` or in an internal network from the browser of a visitor (DNS rebinding).

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - Add the `serializeText` option, which changes or removes `failureReason` and `uniqueKey` before the API returns a job. Set it if you hide payloads, because an error message or a unique key can repeat a value of the payload.

### Patch Changes

- [#785](https://github.com/ueberBrot/monque/pull/785) [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e) - "Go to definition" on a type now opens the TypeScript source in the package instead of the generated declaration file.

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - The Management API no longer answers paths that a URL changes, that contain escapes or that end with a slash, for example `/api/v1/health/../jobs`, `/api/v1/%6Aobs` or `/api/v1/jobs/`. Such a path could pass a rule of your application or proxy that protects `/api/v1/jobs`.

- [#776](https://github.com/ueberBrot/monque/pull/776) [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4) - `createManagementExpressRouter()` keeps options that a class instance inherits. Before, it ignored them without a warning, so an `authorize` method of a class was never called, and in all adapters a serializer that is a method lost its `this`. The same applied to a `serverUrl` method of `openApi`.

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - An action on selected jobs stops when the client disconnects, as it already did with `@monque/management-effect`.

- [#758](https://github.com/ueberBrot/monque/pull/758) [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc) - The origin check of the Management API compares with the `Host` header for every request path.

- [#782](https://github.com/ueberBrot/monque/pull/782) [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b) - If a request has no `managementContext`, the Management API also answers `500` when `serializePayloadByJobName` contains only properties that are not enumerable. Before, it called such a serializer without a context.

- [#782](https://github.com/ueberBrot/monque/pull/782) [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b) - An API request with an invalid `Host` header, for example `a b`, gets `400`. Before, the Express router passed an error to your error handler, and the Effect handler failed with a `ManagementTransportError`.

- [#779](https://github.com/ueberBrot/monque/pull/779) [`9fa28d3`](https://github.com/ueberBrot/monque/commit/9fa28d30a24eaa727fd13c08a51b3ce7c32e5348) - The Management API throws a `TypeError` at the start if `authorize`, `readOnly`, `allowedHosts` or a serializer option is `null`. Before, it treated `null` as a missing option, so `authorize: null` could allow every action.

- [#782](https://github.com/ueberBrot/monque/pull/782) [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b) - The OpenAPI document lists the errors of every route. Before, most read routes listed none, `413` was missing for the actions, and two routes listed a `409` that they never return.
- Updated dependencies [[`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`9a04acd`](https://github.com/ueberBrot/monque/commit/9a04acd56cfcbdf50490b324a54c3ee487a814da), [`06299e9`](https://github.com/ueberBrot/monque/commit/06299e9edc0c6d6fb5a80840274985956349f084), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`68fa71c`](https://github.com/ueberBrot/monque/commit/68fa71c270233b19a4650bda730da031c87a16fb), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`f93d33f`](https://github.com/ueberBrot/monque/commit/f93d33f83f16d47fdd278f50250afff0a25ef256), [`e284cdc`](https://github.com/ueberBrot/monque/commit/e284cdc8521ebb3af03276f97516c2f3ed78d446), [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`13b84ca`](https://github.com/ueberBrot/monque/commit/13b84ca3b4085506c2b2364aad48bc0e893c9795), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`c5e6bce`](https://github.com/ueberBrot/monque/commit/c5e6bce9e790fd066c682e27a09b4e0ecd69fe35), [`c8d4761`](https://github.com/ueberBrot/monque/commit/c8d47613d1a5be286f6676f43876576107b3a465), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18), [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4), [`be962a4`](https://github.com/ueberBrot/monque/commit/be962a418ccfbecc8f7f27931c50dc1d0d0f354e), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`4623957`](https://github.com/ueberBrot/monque/commit/4623957e030c01e165dc694ce96d09561f1b2a63), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`b50ed9f`](https://github.com/ueberBrot/monque/commit/b50ed9f4f025188e2c61fba9c3f42f21c26e60e0), [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18), [`53784d2`](https://github.com/ueberBrot/monque/commit/53784d2543ef57bb69a0b4d0e835fe6a2945ff44), [`d6b402e`](https://github.com/ueberBrot/monque/commit/d6b402e7466b59c595263331954cee7d2a2ee81d), [`ab9ee7d`](https://github.com/ueberBrot/monque/commit/ab9ee7d241200adbbb2d5a82e6048d2c254fd917), [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2), [`96fa2dd`](https://github.com/ueberBrot/monque/commit/96fa2ddc22f15a888622d14513ef49ff3367b947), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`d27cc96`](https://github.com/ueberBrot/monque/commit/d27cc96bd76a90454fec5d50cf760532cfb7d106), [`dd64c38`](https://github.com/ueberBrot/monque/commit/dd64c38ad3920b1c9f958f33a8196b4f1f442ae2), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`27ef637`](https://github.com/ueberBrot/monque/commit/27ef637e67f39fab5b5edc932436daa15961d808), [`4789765`](https://github.com/ueberBrot/monque/commit/4789765c65cbe0d63fe4ccb450e14cd94a183093), [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e), [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4), [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4), [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4), [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902), [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b), [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`9a04acd`](https://github.com/ueberBrot/monque/commit/9a04acd56cfcbdf50490b324a54c3ee487a814da), [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283), [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4), [`9fa28d3`](https://github.com/ueberBrot/monque/commit/9fa28d30a24eaa727fd13c08a51b3ce7c32e5348), [`e691cf2`](https://github.com/ueberBrot/monque/commit/e691cf224832b6dfe539bd81dd22fba4246b7f9b), [`0d304cc`](https://github.com/ueberBrot/monque/commit/0d304cc10069bc5f8aaebe6d09067f5bc0de1b18), [`34ebb2b`](https://github.com/ueberBrot/monque/commit/34ebb2be0a8c6969bc36393ccf464dd8c442a3f4), [`4d16a06`](https://github.com/ueberBrot/monque/commit/4d16a06fa300cfa96bb91387b6bf0e0b8364b0cc), [`1f416e8`](https://github.com/ueberBrot/monque/commit/1f416e8bfe98284350680023f24afbc41e25cf67), [`dfd4347`](https://github.com/ueberBrot/monque/commit/dfd43474f2664c8e4502053ce55b87102020f902), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`43cc92e`](https://github.com/ueberBrot/monque/commit/43cc92e765df2b2e3ae9b1290e639156a5e10ac8), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283)]:
  - @monque/core@2.0.0-next.0
  - @monque/management@2.0.0-next.0

## 0.9.2

### Patch Changes

- [#778](https://github.com/ueberBrot/monque/pull/778) [`a5f6c88`](https://github.com/ueberBrot/monque/commit/a5f6c88d088df988387c8b1eaf1d0a2f7d808a24) - The router no longer answers API paths with `%`, with segments like `..`, or with a slash at the end. Before, a path such as `/health/../jobs` could pass a rule of the host application for `/jobs`.

- [#778](https://github.com/ueberBrot/monque/pull/778) [`a5f6c88`](https://github.com/ueberBrot/monque/commit/a5f6c88d088df988387c8b1eaf1d0a2f7d808a24) - `createManagementExpressRouter()` keeps options that a class instance inherits. Before, it ignored them without a warning, so an `authorize` or `serializePayload` method of a class was never called.

## 0.9.1

### Patch Changes

- [#766](https://github.com/ueberBrot/monque/pull/766) [`9035edb`](https://github.com/ueberBrot/monque/commit/9035edbd35a001690fbd3fc01d9c200aab6e1258) - The origin check of the Management API compares with the `Host` header for every request path. Before, a request with a crafted path could pass as same-origin.

## 0.9.0

### Minor Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - You can use the adapter with Management 0.12.x or 0.13.x.

## 0.8.0

### Minor Changes

- [#696](https://github.com/ueberBrot/monque/pull/696) [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639) - Serve protected RPC at `/rpc` beneath the Management mount. The Express adapter requires `@monque/management` >=0.12.0 <0.13.0.

## 0.7.3

### Patch Changes

- [#668](https://github.com/ueberBrot/monque/pull/668) [`295f8a2`](https://github.com/ueberBrot/monque/commit/295f8a2061298a198a070b03137d472c2820c406) - Support MongoDB Node.js drivers `^6.22.0 || ^7.8.0`. These minimum versions include the connection-pool timeout security fix.

## 0.7.2

### Patch Changes

- Updated dependencies [[`6079d77`](https://github.com/ueberBrot/monque/commit/6079d77eefee84e25f06d9a2de4e00a24720c4e3)]:
  - @monque/management@0.11.0

## 0.7.1

### Patch Changes

- Updated dependencies [[`d437929`](https://github.com/ueberBrot/monque/commit/d4379297baf08da0e5e81158e23ecd50cbc6d93b), [`a13c140`](https://github.com/ueberBrot/monque/commit/a13c1401d8996098879c0daafbc046e543d9be7c)]:
  - @monque/management@0.10.0

## 0.7.0

### Minor Changes

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Update runtime dependencies.

## 0.6.1

### Patch Changes

- Updated dependencies [[`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b), [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b), [`ef79f62`](https://github.com/ueberBrot/monque/commit/ef79f6235ad55b430fceb70b7354d923db5ebd2b)]:
  - @monque/management@0.8.0

## 0.6.0

### Minor Changes

- [#567](https://github.com/ueberBrot/monque/pull/567) [`4f066c2`](https://github.com/ueberBrot/monque/commit/4f066c234d95a32890d232c1232b71ba67de340d) - Bound future wakeup memory during repeated rescheduling while preserving nearby scheduled runs and polling for later jobs.

- [#562](https://github.com/ueberBrot/monque/pull/562) [`70538f4`](https://github.com/ueberBrot/monque/commit/70538f45465e018717d1adaec8bc4533c7acbc28) - Update dependencies.

- [#570](https://github.com/ueberBrot/monque/pull/570) [`d6ea22c`](https://github.com/ueberBrot/monque/commit/d6ea22c17b795d393316f1a4ff725b1ba6292fea) - Reject Management and Express request bodies over 64 KiB before job access, with a configurable `maxBodySize` limit.

- [#566](https://github.com/ueberBrot/monque/pull/566) [`d409afa`](https://github.com/ueberBrot/monque/commit/d409afa68790f5e66e94bbef7c1894c3924e34a4) - Reject browser mutations from untrusted origins. Configure `trustedOrigins` for cross-origin Dashboards; same-origin browsers and originless server clients remain supported.

- [#572](https://github.com/ueberBrot/monque/pull/572) [`d9c9642`](https://github.com/ueberBrot/monque/commit/d9c96422dafe290c1f50d345d9f006a71425c371) - Update mongodb from ^7.6.0 to ^7.7.0.

## 0.5.0

### Minor Changes

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Require `@monque/core` 1.15 or later to match the Management API’s scheduler requirements.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Require `@monque/management` 0.6 or later within the 0.6 series so mounted APIs expose worker policies and renewable lease deadlines.

## 0.4.1

### Patch Changes

- Updated dependencies [[`eb8f455`](https://github.com/ueberBrot/monque/commit/eb8f455ef4c62c5a13613604a7b44b391d458c2b)]:
  - @monque/management@0.5.0

## 0.4.0

### Minor Changes

- [#522](https://github.com/ueberBrot/monque/pull/522) [`75b43f4`](https://github.com/ueberBrot/monque/commit/75b43f4802587c8d32188d712c0750b6b5333571) - Support Management 0.4, including summary job listings, Queue Views filtered by job name, and actions on selected job IDs, through the existing Express router.

  Require `@monque/core` 1.12.0 or newer within version 1 for string job-ID lookup. Upgrade core alongside the adapter.

### Patch Changes

- Updated dependencies [[`75b43f4`](https://github.com/ueberBrot/monque/commit/75b43f4802587c8d32188d712c0750b6b5333571)]:
  - @monque/management@0.4.0

## 0.3.0

### Minor Changes

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Require MongoDB driver ^7.6.0 instead of ^7.2.0.

### Patch Changes

- [#515](https://github.com/ueberBrot/monque/pull/515) [`16070f6`](https://github.com/ueberBrot/monque/commit/16070f63406160f35e892c82442016540daf0639) - Accept management 0.3.x alongside 0.1.x and 0.2.x.

## 0.2.1

### Patch Changes

- [#494](https://github.com/ueberBrot/monque/pull/494) [`e5076bf`](https://github.com/ueberBrot/monque/commit/e5076bf6df19abc06e7861a5f27c28bfd8f7cb8d) Thanks [@renovate](https://github.com/apps/renovate)! - chore(deps): update dependencies

  - @monque/management-express: @monque/core (^1.10.0 → ^1.10.1)
  - @monque/management: @monque/core (^1.10.0 → ^1.10.1)

## 0.2.0

### Minor Changes

- [#476](https://github.com/ueberBrot/monque/pull/476) [`67fa0f3`](https://github.com/ueberBrot/monque/commit/67fa0f36f1fef7eb3b6e9b0b257c92e9043979f9) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Add browser-safe management contract exports for dashboard clients.

## 0.1.0

### Minor Changes

- [#450](https://github.com/ueberBrot/monque/pull/450) [`a872e79`](https://github.com/ueberBrot/monque/commit/a872e797d5d9072f9fa4ed6b683573d05aca654b) Thanks [@ueberBrot](https://github.com/ueberBrot)! - Release the Express adapter for the Monque management surface with mounted OpenAPI
  routes, Express-derived management context, and mount-specific OpenAPI server metadata.
