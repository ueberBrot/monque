---
"@monque/core": major
"@monque/management": major
"@monque/management-express": major
"@monque/management-effect": major
---

`paused`, `hasSchema`, `maxAttempts`, `baseRetryInterval` and `maxBackoffDelay` are now required for each worker in the queue views. If you pass your own scheduler object to the Management API, return all five, otherwise the request fails with status 500.
