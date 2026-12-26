---
"@monque/core": patch
---

`isRecurringJob()` returns false for a stored job with an empty `repeatInterval`, because the scheduler never repeats it.
