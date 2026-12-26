# @monque/dashboard-effect

## 2.0.0-next.0

### Major Changes

- [#742](https://github.com/ueberBrot/monque/pull/742) [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53) - `dashboardEffectLayer` is now `createDashboardEffectLayer`. Rename the import and the call; the options are the same.

- [#761](https://github.com/ueberBrot/monque/pull/761) [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5) - Other websites can no longer show the Dashboard in a frame, where they could trick a user into clicking its buttons. The HTML now has the header `Content-Security-Policy: frame-ancestors 'self'`. If you embed the Dashboard, add the origin of the other website to the new option `frameAncestors`.

- [#736](https://github.com/ueberBrot/monque/pull/736) [`70db430`](https://github.com/ueberBrot/monque/commit/70db4308af6f513a2ecf9770a19491ca2a5d4bf4) - `effect` 4.1 is no longer supported. Use 4.2.1 or a later 4.2 release, which needs OpenTelemetry SDK 3 if you use `@effect/opentelemetry`.

- [#773](https://github.com/ueberBrot/monque/pull/773) [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f) - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.

- [#731](https://github.com/ueberBrot/monque/pull/731) [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283) - All Monque packages now share one version and require each other at that version or later. Upgrade them together.

### Patch Changes

- [#784](https://github.com/ueberBrot/monque/pull/784) [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f) - A file system error, for example a missing permission, answers the request for an asset with a 500 and appears in the log. Before, it answered with a 404 as if the file did not exist.

- [#797](https://github.com/ueberBrot/monque/pull/797) [`9a04acd`](https://github.com/ueberBrot/monque/commit/9a04acd56cfcbdf50490b324a54c3ee487a814da) - `createDashboardEffectLayer()` reads options that a class instance has as getters. Before, it ignored them without a warning. It now ignores an option that it does not know, as `createDashboardExpressRouter()` does. Before, it threw an error.

- [#785](https://github.com/ueberBrot/monque/pull/785) [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e) - "Go to definition" on a type now opens the TypeScript source in the package instead of the generated declaration file.
- Updated dependencies [[`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270), [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc), [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53), [`d765fe6`](https://github.com/ueberBrot/monque/commit/d765fe601c4f323e303603784a01483e7f648a1f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`c7c00ad`](https://github.com/ueberBrot/monque/commit/c7c00ad12c61387da040856663bf5470f0801c3f), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`ccb4bcd`](https://github.com/ueberBrot/monque/commit/ccb4bcd2981f2e91a81c7e91448fb673b111f270), [`d765fe6`](https://github.com/ueberBrot/monque/commit/d765fe601c4f323e303603784a01483e7f648a1f), [`aef4427`](https://github.com/ueberBrot/monque/commit/aef4427abc7c0e8fa7e7e4af6f200c7c556f477d), [`7c42625`](https://github.com/ueberBrot/monque/commit/7c4262505ddc9d2c625d4f1d0326c2270664a5d5), [`7f13af9`](https://github.com/ueberBrot/monque/commit/7f13af98374ca927d39b79034806ca6603086f53), [`c3099bc`](https://github.com/ueberBrot/monque/commit/c3099bcb16d2cfe66df45a597a603a156f2858f4), [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e), [`9aed660`](https://github.com/ueberBrot/monque/commit/9aed660d43bef1ad8dbf621595c183e8f17e3b1f), [`917ea3c`](https://github.com/ueberBrot/monque/commit/917ea3c4a9a853b89cc37cde243455bf534f9283)]:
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
