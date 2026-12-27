---
"@monque/core": major
"@monque/effect": minor
"@monque/tsed": major
---

`schedule()` takes the cron expression and the `uniqueKey` in its options, for example `schedule("report", {}, { cron: "0 9 * * *", uniqueKey: "report" })`. Both are required. If the recurring job exists, `schedule()` changes its cron expression, timezone and payload. Before, it returned the job without a change. If a job that runs once has the key, it throws a `JobStateError`.
