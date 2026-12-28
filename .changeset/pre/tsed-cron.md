---
"@monque/tsed": major
---

`@Cron` jobs no longer multiply. The default `uniqueKey` is `cron:` and the full name of the job, for example `cron:report.daily`. Before, each start of the application added another recurring job if you did not set a `uniqueKey`. The upgrade guide shows how you give the old jobs this key.

- The payload of a `@Cron` job is `null` instead of `{}`.
- `@Cron` accepts worker options such as `concurrency` and `maxAttempts`, and a definition as `name`.
- `@Cron` no longer has the option `session`. To add a recurring job in a transaction, use `@Job` instead of `@Cron`, and call `MonqueService.schedule()` with the session in the transaction.
