---
"@monque/management": patch
"@monque/management-effect": patch
---

The Management API no longer answers paths that contain escapes or end with a slash, for example `/api/v1/%6Aobs`. `@monque/management-effect` also rejects paths that a URL changes, for example `/api/v1/health/../jobs`. Such a path could pass a rule of your application or proxy that protects `/api/v1/jobs`.

A serializer that is a method of a class keeps its `this`.
