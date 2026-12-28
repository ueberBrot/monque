---
"@monque/core": major
"@monque/effect": major
"@monque/tsed": major
---

The scheduler throws a `MonqueError` for an option of 1.x that no longer exists, for example `lockTimeout`, and `register()` and `@Job` throw a `WorkerRegistrationError` for `maxRetries`. The error says what to do. `@Cron` also rejects `session`. `MonqueScheduler.make()` of `@monque/effect` also fails for `instrumentation`. `2.0.0-next.0` ignored these options without a warning, so a job with `maxRetries: 1` ran up to ten times.
