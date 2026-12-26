---
"@monque/core": major
"@monque/tsed": major
"@monque/management": major
---

`avgProcessingDurationMs` in job counts is now `avgTimeToCompletionMs`, because it includes the time that a job waits. This also applies to responses of the Management API.
