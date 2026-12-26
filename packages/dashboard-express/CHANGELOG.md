# @monque/dashboard-express

## 2.0.0-next.0

### Major Changes

- [#761](https://github.com/ueberBrot/monque/pull/761) [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5) - Other websites can no longer show the Dashboard in a frame, where they could trick a user into clicking its buttons. The HTML now has the header `Content-Security-Policy: frame-ancestors 'self'`. If you embed the Dashboard, add the origin of the other website to the new option `frameAncestors`.

- [#742](https://github.com/ueberBrot/monque/pull/742) [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53) - `DashboardExpressRouterOptions` and the argument of an `apiBaseUrl` function are now interfaces, so TypeScript no longer accepts them where it expects a `Record<string, unknown>`. Spread the value into a new object there, for example `{ ...options }`.

- [#773](https://github.com/ueberBrot/monque/pull/773) [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f) - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - All Monque packages now share one version and require each other at that version or later. Upgrade them together.

### Patch Changes

- [#784](https://github.com/ueberBrot/monque/pull/784) [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f) - `apiBaseUrl` can be a method that uses `this`, for example of a class instance. Before, each page request failed with a 500.

- [#785](https://github.com/ueberBrot/monque/pull/785) [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e) - "Go to definition" on a type now opens the TypeScript source in the package instead of the generated declaration file.
- Updated dependencies [[`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53), [`d765fe6`](https://github.com/ueberBrot/monque/commit/d765fe601c4f323e303603784a01483e7f648a1f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270), [`d765fe6`](https://github.com/ueberBrot/monque/commit/d765fe601c4f323e303603784a01483e7f648a1f), [`aef4427`](https://github.com/ueberBrot/monque/commit/aef4427abc7c0e8fa7e7e4af6f200c7c556f477d), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283)]:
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
