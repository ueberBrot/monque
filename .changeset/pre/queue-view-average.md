---
"@monque/core": patch
---

The average duration in `getQueueViewSummaries()` leaves out completed jobs without a creation or update date, like the one in `getQueueStats()`. Before, such jobs counted as 0 milliseconds.
