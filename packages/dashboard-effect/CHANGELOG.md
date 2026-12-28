# @monque/dashboard-effect

## 2.0.0-next.1

### Patch Changes

- Updated dependencies []:
  - @monque/dashboard@2.0.0-next.1

## 2.0.0-next.0

### Major Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `dashboardEffectLayer` is now `createDashboardEffectLayer`. The options are the same.

  - You need Effect 4.2.1 or a later 4.2 release. With `@effect/opentelemetry`, you also need OpenTelemetry SDK 3.
  - If the server cannot read an asset, the request gets status `500`, and the error appears in the log. Before, it got `404`. A missing asset still gets `404`.
  - Options can be getters of a class instance. The layer ignores options that it does not know. Before, it threw an error for them.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Other websites can no longer show the Dashboard in a frame, where they could trick a user into clicking its buttons. The HTML has the header `Content-Security-Policy: frame-ancestors 'self'`.

  - If one of your websites shows the Dashboard in a frame, add its origin to the new option `frameAncestors` of the adapter.
  - The Docker image sends the header too. It has no such option, so replace the header in your reverse proxy.
  - If you serve the Dashboard with your own adapter, send the result of `getDashboardContentSecurityPolicy()` as this header.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - All Monque packages now have the same version, so upgrade them together. The [upgrade guide](https://ueberBrot.github.io/monque/getting-started/upgrade-to-2/) describes each step.

  - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.
  - `import` and `require()` now load the same copy of each package in Node.js. Before, an application that used both had two copies. An `instanceof` check then failed for an error of the other copy, and a job that failed with its `NonRetryableError` ran again.
  - The exports of a module that you load with `require()` are read-only, so a test cannot replace them.

### Patch Changes

- [#785](https://github.com/ueberBrot/monque/pull/785) [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e) - "Go to definition" on a type now opens the TypeScript source in the package instead of the generated declaration file.
- Updated dependencies [[`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d)]:
  - @monque/dashboard@2.0.0-next.0

## 0.2.0

### Minor Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Dashboard Effect now supports Effect 4.2.1 and later 4.2.x releases. You can keep using Effect 4.1.4.

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Update runtime dependencies.

### Patch Changes

- Updated dependencies [[`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948)]:
  - @monque/dashboard@0.9.0

## 0.1.0

### Minor Changes

- [#696](https://github.com/ueberBrot/monque/pull/696) [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639) - Initial release of `@monque/dashboard-effect`: Effect HTTP routes for Dashboard assets and deep links.

### Patch Changes

- Updated dependencies [[`1057e7a`](https://github.com/ueberBrot/monque/commit/1057e7a3451852ace768ec1fc40ceb61bb2e6ee0), [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639)]:
  - @monque/dashboard@0.8.0
