# @monque/dashboard-express

## 2.0.0-next.1

### Patch Changes

- Updated dependencies []:
  - @monque/dashboard@2.0.0-next.1

## 2.0.0-next.0

### Major Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - You can mount the Dashboard and the Management API at the same path. `apiBaseUrl` is optional and defaults to the path of the Dashboard, so `createDashboardExpressRouter()` needs no options.

  - `apiBaseUrl` can be a method that uses `this`. Before, each page request failed with status `500`.
  - `DashboardExpressRouterOptions` is an interface. If you pass it to a parameter of type `Record<string, unknown>`, spread it first: `{ ...options }`.
  - `DashboardExpressApiBaseUrlResolver` and `DashboardExpressApiBaseUrlValue` are gone. Use `DashboardExpressRouterOptions["apiBaseUrl"]`.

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

## 0.6.0

### Minor Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - Update runtime dependencies.

### Patch Changes

- Updated dependencies [[`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948)]:
  - @monque/dashboard@0.9.0

## 0.5.0

### Minor Changes

- [#696](https://github.com/ueberBrot/monque/pull/696) [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639) - Use the shared Dashboard renderer and fallback policy. Requires Dashboard 0.8.x.

### Patch Changes

- Updated dependencies [[`1057e7a`](https://github.com/ueberBrot/monque/commit/1057e7a3451852ace768ec1fc40ceb61bb2e6ee0), [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639)]:
  - @monque/dashboard@0.8.0

## 0.4.1

### Patch Changes

- Updated dependencies [[`d437929`](https://github.com/ueberBrot/monque/commit/d4379297baf08da0e5e81158e23ecd50cbc6d93b), [`1f15718`](https://github.com/ueberBrot/monque/commit/1f15718464bc0dddd523bf637922e309a1dcf828), [`4297519`](https://github.com/ueberBrot/monque/commit/4297519597af11483aebdf5f4fd5716b5573f868)]:
  - @monque/dashboard@0.7.0

## 0.4.0

### Minor Changes

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Update runtime dependencies.

### Patch Changes

- Updated dependencies [[`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186), [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186), [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186), [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186)]:
  - @monque/dashboard@0.6.0

## 0.3.1

### Patch Changes

- Updated dependencies [[`3fd5079`](https://github.com/ueberBrot/monque/commit/3fd50796372adf61d1b60ea3eb6b56ebe14212bd)]:
  - @monque/dashboard@0.5.0

## 0.3.0

### Minor Changes

- [#562](https://github.com/ueberBrot/monque/pull/562) [`70538f4`](https://github.com/ueberBrot/monque/commit/70538f45465e018717d1adaec8bc4533c7acbc28) - Update dependencies.

### Patch Changes

- Updated dependencies [[`70538f4`](https://github.com/ueberBrot/monque/commit/70538f45465e018717d1adaec8bc4533c7acbc28)]:
  - @monque/dashboard@0.4.0

## 0.2.0

### Minor Changes

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Update the bundled Dashboard dependency to the 0.3 series alongside its Management contract update.

### Patch Changes

- Updated dependencies [[`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f), [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f), [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f), [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f), [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f), [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f), [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f)]:
  - @monque/dashboard@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [[`eb8f455`](https://github.com/ueberBrot/monque/commit/eb8f455ef4c62c5a13613604a7b44b391d458c2b)]:
  - @monque/dashboard@0.2.0

## 0.1.0

### Minor Changes

- [#522](https://github.com/ueberBrot/monque/pull/522) [`75b43f4`](https://github.com/ueberBrot/monque/commit/75b43f4802587c8d32188d712c0750b6b5333571) - Initial release of the Express dashboard adapter. Serve the bundled dashboard without a frontend build, with configurable Management API URLs, nested mount paths, direct links, optional automatic refresh, and your application's authentication middleware.

### Patch Changes

- Updated dependencies [[`75b43f4`](https://github.com/ueberBrot/monque/commit/75b43f4802587c8d32188d712c0750b6b5333571)]:
  - @monque/dashboard@0.1.0
