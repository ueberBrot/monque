---
"@monque/management": patch
---

An action on a job that does not exist calls `authorize` without `job` before the API answers `404`. Before, a user without the permission got `404` instead of `403` and learned that the job does not exist.
