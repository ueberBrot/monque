---
"@monque/management": major
---

The bulk actions `cancel`, `retry` and `delete` now reject an empty selector with status 400 instead of changing every job. JSON leaves out a filter without a value, so `deleteJobs({ name: undefined })` deleted every job. To change the jobs of every name, send a `status` or a date.
