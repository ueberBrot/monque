---
"@monque/core": major
---

Jobs start sooner, and each write costs less.

- `initialize()` creates three fewer indexes: `name_1_status_1`, `lastHeartbeat_1_status_1` and `status_1_lockedAt_1_lastHeartbeat_1`. Existing collections keep them until you drop them.
- The scheduler no longer waits 100 to 200 milliseconds before it claims new jobs. It runs several claims at the same time, and one update can claim many jobs.
- Workers that share `instanceConcurrency` divide its free slots. A claimed job runs with the worker that is registered when it starts.
- `job:complete` and `job:fail` no longer read the payload from MongoDB again. Their `job.data` is the stored payload that the scheduler claimed. For a job without a schema, your handler gets the same object, so the events show its changes.
