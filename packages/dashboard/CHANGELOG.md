# @monque/dashboard

## 2.0.0-next.1

No changes in this release.

## 2.0.0-next.0

### Major Changes

- [#793](https://github.com/ueberBrot/monque/pull/793) [`567ac0d`](https://github.com/ueberBrot/monque/commit/567ac0d2f5191aa5300cb319cb5924c58dd4c8cc) - The Dashboard needs version 2.0 of the Management API. If you deploy them separately, for example with the Docker image, upgrade both together.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - `getDashboardAssetMetadata()` returns all data that an adapter needs, and the package contains the Vite manifest.

  - `getDashboardManifestPath` is gone. Join `getDashboardAssetDirectory()` with the `manifestPath` of the metadata.
  - `DASHBOARD_RUNTIME_CONFIG_GLOBAL` and `DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID` are gone. Read these names from the metadata.
  - `DashboardRuntimeConfigSchema` is gone. Validate a configuration with `parseDashboardRuntimeConfig()`.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Other websites can no longer show the Dashboard in a frame, where they could trick a user into clicking its buttons. The HTML has the header `Content-Security-Policy: frame-ancestors 'self'`.

  - If one of your websites shows the Dashboard in a frame, add its origin to the new option `frameAncestors` of the adapter.
  - The Docker image sends the header too. It has no such option, so replace the header in your reverse proxy.
  - If you serve the Dashboard with your own adapter, send the result of `getDashboardContentSecurityPolicy()` as this header.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - All Monque packages now have the same version, so upgrade them together. The [upgrade guide](https://ueberBrot.github.io/monque/getting-started/upgrade-to-2/) describes each step.

  - You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.
  - `import` and `require()` now load the same copy of each package in Node.js. Before, an application that used both had two copies. An `instanceof` check then failed for an error of the other copy, and a job that failed with its `NonRetryableError` ran again.
  - The exports of a module that you load with `require()` are read-only, so a test cannot replace them.

### Patch Changes

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Fix problems with keyboards and screen readers.

  - `/` no longer opens the command menu on German and French keyboards. Use `?`, or `K` with Ctrl or Cmd.
  - If you close the command menu, the focus returns to the element that you were on.
  - Screen readers announce the selected date and time of a date field.
  - Loading placeholders stand still if the user prefers reduced motion.

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Fix the display of jobs, dates and counts.

  - The page of a job shows and copies payloads that contain a `Date`, `BigInt`, `Map` or `Set`.
  - If you do not change a time in the reschedule dialog or a date filter, it stays exact. Before, a job could move one hour earlier at the end of summer time.
  - Pages open if the address has a parameter that the Dashboard does not know, such as `utm_source`. An invalid value falls back to its default.
  - "Select all jobs on this page" checks every selected row, also after a refresh.
  - The list of available actions on the Health page includes pause and resume.
  - Texts are shorter and correct for one job. "Failure limit" is now "Attempt limit".

- [#812](https://github.com/ueberBrot/monque/pull/812) [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d) - Pages keep their data and buttons if a refresh fails, and show the error above them. Before, one failed refresh replaced a Queue Views page or the Health page with the error.

  - If the host denies access, the Dashboard hides and forgets the loaded data. Before, the data appeared again if the next refresh failed for another reason.
  - The page of a job keeps its actions if a refresh of the permissions fails. If the permissions never loaded, it shows the error with a Retry button.
  - If the Dashboard cannot start, the browser console shows the cause.

- [#785](https://github.com/ueberBrot/monque/pull/785) [`e157b12`](https://github.com/ueberBrot/monque/commit/e157b12cfa9f2d7102456be8689607b47ad4af8e) - "Go to definition" on a type now opens the TypeScript source in the package instead of the generated declaration file.

## 0.9.1

### Patch Changes

- [#725](https://github.com/ueberBrot/monque/pull/725) [`9666087`](https://github.com/ueberBrot/monque/commit/96660874217c803e744e0a066ab9676afeb93bae) - The Dashboard package no longer includes two unused developer-tool fonts, which makes its browser assets about 155 kB smaller.

## 0.9.0

### Minor Changes

- [#717](https://github.com/ueberBrot/monque/pull/717) [`b2da212`](https://github.com/ueberBrot/monque/commit/b2da21202a6d913735c238f8dacd52ba7af96948) - The Dashboard now includes oRPC 2.0.0-beta.55, Base UI 1.10.0 and TanStack Hotkeys 1.0.1.

## 0.8.0

### Minor Changes

- [#684](https://github.com/ueberBrot/monque/pull/684) [`1057e7a`](https://github.com/ueberBrot/monque/commit/1057e7a3451852ace768ec1fc40ceb61bb2e6ee0) - The Dashboard requires `@monque/management` 0.12.x and sends requests to `<Management mount>/rpc`. Upgrade the Management server before deploying this Dashboard.

- [#696](https://github.com/ueberBrot/monque/pull/696) [`7e83d7c`](https://github.com/ueberBrot/monque/commit/7e83d7c089bf06950a2256b03fcd90794d909639) - Export shared Dashboard HTML rendering and SPA fallback helpers from the asset-only build.

## 0.7.1

### Patch Changes

- [#662](https://github.com/ueberBrot/monque/pull/662) [`78417ac`](https://github.com/ueberBrot/monque/commit/78417ac41f8bb1e65fc6307d8049b8cd9d0043c6) - Cap Dashboard polling delays after jitter and backoff to prevent timer overflow from triggering rapid requests.

- [#661](https://github.com/ueberBrot/monque/pull/661) [`a1f1e8d`](https://github.com/ueberBrot/monque/commit/a1f1e8d30589a0773734197d50783c8747398db7) - Build packaged Dashboard assets in production mode to exclude React development diagnostics and reduce initial JavaScript downloads.

- [#663](https://github.com/ueberBrot/monque/pull/663) [`024989e`](https://github.com/ueberBrot/monque/commit/024989e2a3e3684c65b864235b7707f165ba0e0d) - Display "Not set" in Job details when a Job has no heartbeat interval.

## 0.7.0

### Minor Changes

- [#610](https://github.com/ueberBrot/monque/pull/610) [`d437929`](https://github.com/ueberBrot/monque/commit/d4379297baf08da0e5e81158e23ecd50cbc6d93b) - Update Zod to 4.6.7 and the bundled oRPC clients to 1.16.1.

- [#617](https://github.com/ueberBrot/monque/pull/617) [`1f15718`](https://github.com/ueberBrot/monque/commit/1f15718464bc0dddd523bf637922e309a1dcf828) - Update the bundled Dashboard to React 19.3.1, Base UI 1.9.0, TanStack Table 9.3.1, TanStack Hotkeys 0.17.0, and cn 0.5.0.

### Patch Changes

- [#618](https://github.com/ueberBrot/monque/pull/618) [`4297519`](https://github.com/ueberBrot/monque/commit/4297519597af11483aebdf5f4fd5716b5573f868) - Keep cached Jobs, selections, open confirmations, and action failure feedback visible when a Jobs-list refresh fails transiently. Continue replacing cached content when either Jobs or capability reads report an authentication or authorization failure.

## 0.6.0

### Minor Changes

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Display Job priority in Job lists, Queue Views, and Job details.

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Change a pending Job's priority from its row menu or detail view, with confirmation.

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Set one priority for up to 100 selected pending Jobs, with scope confirmation and feedback for partial failures.

### Patch Changes

- [#597](https://github.com/ueberBrot/monque/pull/597) [`8f5c671`](https://github.com/ueberBrot/monque/commit/8f5c671d76f4510a3564adb4ef58282812da8186) - Show keyboard shortcuts for the operator's platform: Command on macOS and Ctrl on Windows and Linux.

## 0.5.1

### Patch Changes

- [#590](https://github.com/ueberBrot/monque/pull/590) [`96c48a5`](https://github.com/ueberBrot/monque/commit/96c48a5917aa6bba37b585f8aace74fa298d43d0) - Keep loaded Job details and open action confirmations available when background refreshes fail. Authentication, permission, and missing-Job errors continue to block the detail view.

## 0.5.0

### Minor Changes

- [#589](https://github.com/ueberBrot/monque/pull/589) [`3fd5079`](https://github.com/ueberBrot/monque/commit/3fd50796372adf61d1b60ea3eb6b56ebe14212bd) - Update runtime dependencies.

## 0.4.0

### Minor Changes

- [#562](https://github.com/ueberBrot/monque/pull/562) [`70538f4`](https://github.com/ueberBrot/monque/commit/70538f45465e018717d1adaec8bc4533c7acbc28) - Update dependencies.

## 0.3.0

### Minor Changes

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Show renewable lease deadlines in job lifecycle details.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Pause processing on the attached scheduler from Health, or pause a local worker from its Queue View. Controls show the target instance and respect permissions and read-only mode.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Resume local processing from Health and Queue Views, with explanations when an instance-wide pause prevents a worker from resuming.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Update the Management contract dependency to the 0.6 series for compatibility with worker policy and renewable lease metadata.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Show local worker pause state in Queue Views and distinguish an instance-wide pause from a worker pause.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Show worker concurrency and effective retry settings in Queue View details.

- [#543](https://github.com/ueberBrot/monque/pull/543) [`7c53658`](https://github.com/ueberBrot/monque/commit/7c5365873451968e15d14627efd8140dc656c15f) - Show whether a local worker uses Standard Schema payload validation in its Queue View.

## 0.2.0

### Minor Changes

- [#534](https://github.com/ueberBrot/monque/pull/534) [`eb8f455`](https://github.com/ueberBrot/monque/commit/eb8f455ef4c62c5a13613604a7b44b391d458c2b) - Show the schedule timezone beside a recurring job's cron expression in Job detail,
  separately from the browser timezone used to display timestamps. Upgrade Management
  alongside Dashboard so configured timezones are available in API responses.

## 0.1.0

### Minor Changes

- [#522](https://github.com/ueberBrot/monque/pull/522) [`75b43f4`](https://github.com/ueberBrot/monque/commit/75b43f4802587c8d32188d712c0750b6b5333571) - Initial release of the Monque dashboard: Queue Views, filterable and shareable job lists, payload and error inspection, individual and bulk job actions, and scheduler health. Includes responsive light and dark themes, prebuilt assets, and support for your application's authentication and permissions.
