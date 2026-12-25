---
"@monque/management": patch
---

`trustedOrigins` throws a `TypeError` for an origin with a wildcard, such as `https://*.example.com`. It never matched a request. List the origin of each subdomain instead.
