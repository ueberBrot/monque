---
"@monque/core": minor
"@monque/effect": minor
---

A handler can return a promise with any value, so `(job) => mailer.send(job.data)` needs no wrapper. An Effect Worker can succeed with any value.
