---
"@monque/core": patch
---

If the write of a job's result fails, the scheduler now sends it a second time, unless no MongoDB server is available. Before, one failed write counted as a failed attempt, although the handler had succeeded.
