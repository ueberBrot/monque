---
"@monque/management": patch
"@monque/management-express": patch
"@monque/management-effect": patch
---

The Management API no longer answers paths that a URL changes, that contain escapes or that end with a slash, for example `/api/v1/health/../jobs`, `/api/v1/%6Aobs` or `/api/v1/jobs/`. Such a path could pass a rule of your application or proxy that protects `/api/v1/jobs`.
