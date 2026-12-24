---
"@monque/core": patch
---

A stored job with a `nextRunAt` that JavaScript cannot represent no longer makes the scheduler query MongoDB ten times a second.
