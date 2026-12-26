---
"@monque/management": minor
"@monque/management-express": minor
"@monque/management-effect": minor
---

Add the `serializeText` option, which changes or removes `failureReason` and `uniqueKey` before the API returns a job. Set it if you hide payloads, because an error message or a unique key can repeat a value of the payload.
