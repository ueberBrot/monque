---
"@monque/management": patch
"@monque/management-effect": patch
"@monque/management-express": patch
---

A job without a payload or without a valid date no longer makes the job list fail with status `500`. The API returns `null` for the payload. For a date, it returns the closest date between the years 0 and 9999. For a missing date, it returns `0000-01-01T00:00:00.000Z`.

The errors of an action on selected jobs have the order of the job IDs in the request.
