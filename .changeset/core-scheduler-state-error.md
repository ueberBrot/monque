---
"@monque/core": major
---

A scheduler that is not initialized, is disposed or has the `schedulerInstanceId` of another active scheduler throws a `SchedulerStateError`. `ConnectionError` now always means that MongoDB failed.
