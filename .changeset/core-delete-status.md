---
"@monque/core": minor
"@monque/effect": minor
"@monque/tsed": minor
"@monque/management": patch
---

`deleteJob(id, { status })` deletes a job only if it still has this status, and fails with a `JobStateError` otherwise. The Management API uses it, so it answers `409` if the status of a job changes while `authorize` decides about its deletion.
