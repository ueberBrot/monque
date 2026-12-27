---
"@monque/core": patch
---

Fix problems with failovers, outages and stored jobs.

- If MongoDB is not available when a handler succeeds, the scheduler tries to store the result again for up to `leaseDuration`. If only the write fails, it sends the result a second time. Before, the job counted as failed or ran again. If a result was stored but the response got lost, the event `job:complete` or `job:fail` still follows.
- If MongoDB ends the Change Stream, for example at a failover, the scheduler opens another one. Before, it found jobs of other processes only with the safety poll.
- If the unique key of a job is in use, `retryJob()` throws a `JobStateError`. `retryJobs()` retries all other jobs and reports this job in `errors`.
- Conflicts of unique keys also work if the connection comes from another copy of the `mongodb` package, for example that of Mongoose.
- The check for another scheduler with the same `schedulerInstanceId` always reads from the primary. Before, a secondary with old data could hide a running scheduler.
- A stored job with an invalid `nextRunAt` no longer makes the scheduler query MongoDB ten times a second.
- The average time to completion is never negative, and `getQueueViewSummaries()` leaves out completed jobs without a creation or update date.
- Changes to the `jobRetention` object after you created the scheduler have no effect. Before, the scheduler used them without a check.
- The stack of a Monque error starts at the line that creates the error.
