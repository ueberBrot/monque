---
"@monque/core": major
---

Remove `getJobs()` and `GetJobsFilter`. Use `getJobsWithCursor()`, which takes the same conditions in `filter`, sorts by ID unless you pass `sort`, and returns 50 jobs per page by default.
