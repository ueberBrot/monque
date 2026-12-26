---
"@monque/management-express": patch
---

The router no longer answers paths with `%` or path segments like `..`. Before, a path such as `/health/../jobs` could pass a rule of the host application for `/jobs`.
