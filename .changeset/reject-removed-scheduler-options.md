---
"@monque/core": major
"@monque/effect": major
"@monque/tsed": major
---

The scheduler and its workers throw a `MonqueError` for an option of 1.x that no longer exists, for example `maxRetries` or `lockTimeout`. The error names the new option. `2.0.0-next.0` ignored these options without a warning, so a job with `maxRetries: 1` ran up to ten times.
