---
"@monque/management": patch
"@monque/management-effect": patch
"@monque/management-express": patch
---

A job without a payload or without a valid date no longer makes the job list fail with status `500`. The API returns `null` for the payload, and dates between the years 0 and 9999. A missing `createdAt`, `updatedAt` or `nextRunAt` becomes `0000-01-01T00:00:00.000Z`. A date that JavaScript cannot represent becomes the end of the year 9999.

The errors of an action on selected jobs have the order of the job IDs in the request.
