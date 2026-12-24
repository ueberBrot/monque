---
"@monque/core": major
"@monque/tsed": major
---

Remove the `lockTimeout`, `heartbeatInterval` and `recoverStaleJobs` options. Use `leaseDuration` instead: the heartbeat runs every tenth of it, and every instance recovers expired leases.
