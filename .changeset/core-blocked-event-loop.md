---
"@monque/core": patch
---

Fix a single scheduler that ran jobs twice after its handlers blocked the event loop longer than the lease. A scheduler also checks that it still owns a job before it starts one when the claim took almost half the lease.
