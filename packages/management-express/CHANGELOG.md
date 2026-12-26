# @monque/management-express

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
