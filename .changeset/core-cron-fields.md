---
"@monque/core": major
---

`schedule()`, `getNextCronDate()` and `validateCronExpression()` reject cron expressions that do not have five fields, `@secondly`, and expressions with `H`. Before, an expression with a missing field, such as `9 * * 1`, ran every minute for an hour, and `H` got another random value after each run. Stored jobs with such an expression continue to run.
