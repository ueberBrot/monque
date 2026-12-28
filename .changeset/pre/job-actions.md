---
"@monque/core": minor
"@monque/tsed": minor
---

Change a job only if it still has the status that you expect. `deleteJob(id, { status })` and `retryJob(id, { status })` throw a `JobStateError` if the status is different.

`cancelJob()`, `retryJob()`, `rescheduleJob()`, `setJobPriority()` and `deleteJob()` also accept the `ObjectId` of a job, for example `job._id`.
