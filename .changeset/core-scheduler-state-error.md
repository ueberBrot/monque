---
"@monque/core": major
"@monque/tsed": major
---

A scheduler that is not initialized, is disposed or has the `schedulerInstanceId` of another active scheduler throws a `SchedulerStateError` instead of a `ConnectionError`.
