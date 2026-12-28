---
"@monque/tsed": major
---

Each job runs in its own `DIContext`, also when an HTTP request or another job adds it. Before, `context()` and `inject()` in a job could return the services of a request, even of another user.

- Job methods receive `{ signal }` as a second argument, so they can end long work when the application shuts down. If a job method already has an optional second parameter, remove it.
- `context().get("MONQUE_JOB")` returns `undefined`. The job is the first argument of the job method, so pass it on.
- An error in the `$onDestroy` hook of a request-scoped provider no longer changes the result of a job. `MonqueModule` logs it as `MONQUE_JOB_CLEANUP_ERROR`. Before, the job ran again.
