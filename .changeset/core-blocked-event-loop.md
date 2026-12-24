---
"@monque/core": patch
---

Fix a scheduler that recovered and repeated its own jobs after handlers blocked the event loop longer than the lease.
