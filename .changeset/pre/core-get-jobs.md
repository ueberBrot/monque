---
"@monque/core": major
---

Remove `getJobs()`, its Effect version and `GetJobsFilter`. Use `getJobsWithCursor()`, which takes the same conditions in `filter`, sorts by ID unless you pass `sort`, returns 50 jobs per page by default, and pages with a cursor instead of `skip`.
