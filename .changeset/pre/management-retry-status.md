---
"@monque/management": patch
---

The Management API answers `409` if the status of a job changes while `authorize` decides about its retry. If you pass your own facade to the Management API, its `retryJob` must pass the second argument on.
