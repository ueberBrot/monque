---
"@monque/management": patch
---

A job without a payload or with a date outside the years 0 to 9999 no longer makes the job list fail with status 500. The API returns `null` for the payload and the closest date in this range. If JavaScript cannot represent the date, it returns the last date of the year 9999.
