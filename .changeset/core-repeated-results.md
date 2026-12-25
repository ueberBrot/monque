---
"@monque/core": patch
---

If MongoDB does not accept the result of a job, the scheduler now sends it a second time. Before, one failed write counted as a failed attempt, although the handler had succeeded.
