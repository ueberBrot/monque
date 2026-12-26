---
"@monque/management": patch
"@monque/management-express": patch
---

If a request has no `managementContext`, the Management API also answers `500` when `serializePayloadByJobName` contains only properties that are not enumerable. Before, it called such a serializer without a context.
