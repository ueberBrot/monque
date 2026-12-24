---
"@monque/core": patch
---

Fix jobs that ran twice after handlers blocked the event loop longer than the lease. A scheduler now checks that it still owns a job before it starts one whose claim took at least half the lease.
