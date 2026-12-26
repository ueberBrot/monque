---
"@monque/management": patch
---

A stored job without a `createdAt`, `updatedAt` or `nextRunAt` has the first possible date, `0000-01-01T00:00:00.000Z`, in the Management API. Before, every request that returned this job failed with a `500`.
