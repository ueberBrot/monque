---
"@monque/tsed": major
---

The `DIContext` of a job no longer contains the key `MONQUE_JOB`. The job is the first argument of the job method, so pass it on instead of calling `context().get("MONQUE_JOB")`.
