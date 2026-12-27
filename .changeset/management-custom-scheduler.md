---
"@monque/management": major
"@monque/management-express": major
---

If you pass your own scheduler object instead of a `Monque` instance, change it. A `Monque` instance needs no change.

- Rename `getJobsWithCursor()` to `listJobs()` and `isHealthy()` to `isRunning()`, and add `listJobSummaries()`.
- Read `createdBefore` and `createdAfter` in the bulk methods instead of `olderThan` and `newerThan`. Otherwise they ignore the date and select too many jobs.
- Return `avgTimeToCompletionMs` in the counts, and `priority` in each job.
- Pass on the second argument of `retryJob()` and `deleteJob()`. It contains the status that the job must still have. The API answers `409` if the status changed while `authorize` decided.
- Return `paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` for each worker in the queue views. Without them, the request fails with status `500`.
- `isRunning()`, `getProcessingState()`, `pause()` and `resume()` can return a promise. If you call them on a value of type `ManagementMonque`, await the result.
- `@monque/management` exports the types `ManagementCursorOptions` and `ManagementJobSelector` for the arguments.
