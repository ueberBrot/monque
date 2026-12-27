---
"@monque/core": major
"@monque/effect": minor
"@monque/tsed": major
"@monque/management": major
---

Rename `getJobsWithCursor()` to `listJobs()` and `getJobSummariesWithCursor()` to `listJobSummaries()`, and remove `getJobs()` and `GetJobsFilter`. `listJobs()` sorts by ID unless you pass `sort`, returns 50 jobs per page by default, and pages with a cursor instead of `skip`. It throws an `InvalidJobQueryError` for an unknown option. If the filter has a definition, TypeScript knows the payload of the jobs.
