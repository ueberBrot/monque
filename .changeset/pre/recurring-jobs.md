---
"@monque/core": major
"@monque/tsed": major
---

`schedule()` takes the cron expression and the `uniqueKey` in its options, for example `schedule("report", {}, { cron: "0 9 * * *", uniqueKey: "report" })`. Both are required.

- If a pending or processing recurring job has the same name and `uniqueKey`, `schedule()` changes its cron expression, timezone and payload, and its priority if you pass one. Before, it returned the job without a change. Do not change a cron expression or a timezone while 1.x processes still run.
- Recurring jobs that 1.x stored without a `uniqueKey` continue to run next to the new ones. The upgrade guide shows how you give them a key.
- If such a job runs only once, `schedule()` throws a `JobStateError`.
- A cron expression must have five fields or be a name such as `@daily`. In `schedule()`, `getNextCronDate()` and `validateCronExpression()`, all others throw an `InvalidCronError`, for example an expression with a missing field, `@secondly`, or an expression with `H`. Before, `9 * * 1` ran every minute for an hour. Stored jobs with such an expression continue to run.
- In autumn, a daily job runs only once on the day of the clock change. Only a job that runs in all 24 hours also runs in the repeated hour. In spring, a job around midnight no longer skips a day.
- `isRecurringJob()` returns false for a job with an empty `repeatInterval`, because the scheduler never repeats it.
