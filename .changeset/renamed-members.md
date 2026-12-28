---
"@monque/core": major
"@monque/tsed": major
---

Methods and fields have clearer names.

- `getJobsWithCursor()` is now `listJobs()`, and `getJobSummariesWithCursor()` is now `listJobSummaries()`.
- `isHealthy()` is now `isRunning()`. It tells whether the scheduler is started and does not ask MongoDB.
- `now()` and `NowOptions` are gone. `enqueue()` without `runAt` does the same.
- Bulk methods select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`.
- `avgProcessingDurationMs` in the job counts is now `avgTimeToCompletionMs`, because it includes the time that a job waits.
- In `getQueueViewSummaries()`, `worker.maxRetries` is now `worker.maxAttempts`. Each worker always has `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay`.
