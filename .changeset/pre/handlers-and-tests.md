---
"@monque/core": minor
---

Handlers need no wrapper, and tests can control the time and the retry delays.

- A handler can return a promise with any value, so `(job) => mailer.send(job.data)` needs no wrapper.
- Set the new option `clock` to control timers and dates in tests. Set `random` to get the same retry delays on every run.
