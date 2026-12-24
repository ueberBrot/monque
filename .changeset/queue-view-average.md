---
"@monque/core": patch
---

The average duration in `getQueueViewSummaries()` leaves out completed jobs without valid dates, like the one in `getQueueStats()`. Before, such jobs counted as 0 milliseconds.
