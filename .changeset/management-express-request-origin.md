---
"@monque/management-express": patch
---

The origin check of the Management API compares with the `Host` header for every request path. Before, a request with a crafted path could pass as same-origin.
