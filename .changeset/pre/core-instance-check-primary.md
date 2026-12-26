---
"@monque/core": patch
---

The check for another scheduler with the same `schedulerInstanceId` reads from the primary, whatever the read preference of your client. Before, a secondary that lags behind could hide a running scheduler, or report one that had already stopped.
