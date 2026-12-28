---
"@monque/core": major
"@monque/tsed": major
---

A listener that throws no longer makes a scheduler method reject. The other listeners still run, and a `scheduler:error` event reports the error, also if the promise of an async listener rejects.

- The event `job:error` is now `scheduler:error`. It reports errors of the scheduler. Failed jobs still emit `job:fail`.
- Listen to `scheduler:error`. Without a listener for it, the error of another listener becomes an uncaught exception, and you do not see other errors of the scheduler.
- A disposed scheduler throws a `SchedulerStateError` instead of a `ConnectionError`. A scheduler with the `schedulerInstanceId` of another active scheduler does the same.
