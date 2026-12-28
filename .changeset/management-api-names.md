---
"@monque/management": major
"@monque/management-effect": major
"@monque/management-express": major
---

The Management API uses the new names of `@monque/core`. If you wrote your own client, change it. If your `authorize` hook reads the dates of a bulk request in `selector`, change it too. Otherwise it no longer finds them.

- Bulk requests select jobs with `createdBefore` and `createdAfter` instead of `olderThan` and `newerThan`.
- A bulk request with an empty selector gets status `400`. Before, it changed every job. JSON leaves out a filter without a value, so `deleteJobs({ name: undefined })` deleted every job. To change the jobs of every name, send a `status` or a date.
- `avgProcessingDurationMs` in the counts is now `avgTimeToCompletionMs`.
- `scheduler.healthy` in the health response is now `scheduler.running`.
- `worker.maxRetries` in the queue views is now `worker.maxAttempts`, and every field of `worker` is always there.
- `setJobPriority`, `pause` and `resume` are always in the `actions` of the capabilities. `CapabilityActionsDtoSchema` requires them.
