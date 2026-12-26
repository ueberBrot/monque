---
"@monque/core": patch
---

If MongoDB is not available when a handler succeeds, the scheduler tries to store the result again for up to `leaseDuration`. Before, the job counted as failed or ran again after its lease. If a result was stored but its response got lost, the scheduler now emits `job:complete` or `job:fail`.
