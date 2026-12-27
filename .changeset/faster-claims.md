---
"@monque/core": major
---

Jobs start sooner, and each write costs less.

- `initialize()` creates three fewer indexes: `name_1_status_1`, `lastHeartbeat_1_status_1` and `status_1_lockedAt_1_lastHeartbeat_1`. Existing collections keep them until you drop them.
- The scheduler claims jobs for all free slots at the same time, and one update can claim many jobs. Before, it collected jobs for 100 to 200 milliseconds first.
- Workers that share `instanceConcurrency` divide its free slots. A claimed job runs with the worker that is registered when it starts.
- `job:complete` and `job:fail` no longer read the payload from MongoDB again. Their `job.data` is the object that your handler received, so it includes the changes of your handler.
