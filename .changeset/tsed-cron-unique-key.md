---
"@monque/tsed": major
---

The default `uniqueKey` of a `@Cron` job is `cron:` and its full name, for example `cron:report.daily`. Before, each start of the application added another recurring job if you did not set a `uniqueKey`.
