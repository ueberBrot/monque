---
"@monque/tsed": patch
---

An error in the `$onDestroy` hook of a request-scoped provider no longer changes the result of a job. `MonqueModule` logs it as `MONQUE_JOB_CLEANUP_ERROR`. Before, a job that succeeded or threw a `NonRetryableError` ran again.
