---
"@monque/core": major
"@monque/tsed": major
---

`schedule()` takes the cron expression and the `uniqueKey` in its options, for example `schedule("report", {}, { cron: "0 9 * * *", uniqueKey: "report" })`. Both are required.

- If the recurring job exists, `schedule()` changes its cron expression, timezone and payload. Before, it returned the job without a change.
- If a job that runs once has the key, `schedule()` throws a `JobStateError`.
- A cron expression must have five fields or be a name such as `@daily`. In `schedule()`, `getNextCronDate()` and `validateCronExpression()`, all others throw an `InvalidCronError`, for example an expression with a missing field, `@secondly`, or an expression with `H`. Before, `9 * * 1` ran every minute for an hour. Stored jobs with such an expression continue to run.
- In autumn, a daily job runs only once on the day of the clock change. Only a job that runs in all 24 hours also runs in the repeated hour. In spring, a job around midnight no longer skips a day.
- `isRecurringJob()` returns false for a job with an empty `repeatInterval`, because the scheduler never repeats it.
