# @monque/effect

## 2.0.0-next.1

### Major Changes

- [#813](https://github.com/ueberBrot/monque/pull/813) [`0aa5ff5`](https://github.com/ueberBrot/monque/commit/0aa5ff5f629e4082c2bd95ab8daf6bd5afb1a507) - The scheduler throws a `MonqueError` for an option of 1.x that no longer exists, for example `lockTimeout`, and `register()` and `@Job` throw a `WorkerRegistrationError` for `maxRetries`. The error says what to do. `@Cron` also rejects `session`. `MonqueScheduler.make()` of `@monque/effect` also fails for `instrumentation`. `2.0.0-next.0` ignored these options without a warning, so a job with `maxRetries: 1` ran up to ten times.

## 2.0.0-next.0

### Minor Changes

- [#735](https://github.com/ueberBrot/monque/pull/735) [`2501b5e`](https://github.com/ueberBrot/monque/commit/2501b5edbb564773959542094e6ff5d081a80f60) - Initial release. Run Monque in an Effect application with a scoped scheduler, Effect workers and typed errors. You need Effect 4.2.1 or a later 4.2 release, and Node.js 22.24 or later.

  - `MonqueScheduler` replaces the Effect API of `@monque/core` 1.x. Its methods return Effects, and they accept the definitions of `defineJob()`.
  - A worker is an Effect. It can succeed with any value.
  - `scheduler.events` is a stream of all scheduler events and replaces `monque.on()`.
  - `withTransaction()` runs an Effect in a MongoDB transaction. The driver repeats it after a write conflict, and the errors of the Effect keep their types.
  - Spans and metrics go to the `Tracer` and the metric registry of the Effect that makes the scheduler. Spans inside a worker are children of `monque.worker`.

### Patch Changes

- Updated dependencies [[`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`329df09`](https://github.com/ueberBrot/monque/commit/329df09dec1ad36c1a00153d3d8f4cfab8eff1ac), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d), [`52d1a45`](https://github.com/ueberBrot/monque/commit/52d1a453d8907430e038f6f76d515cd93e63706d)]:
  - @monque/core@2.0.0-next.0
