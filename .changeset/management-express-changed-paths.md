---
"@monque/management-express": patch
---

The router no longer answers API paths with `%`, with segments like `..`, or with a slash at the end. Before, a path such as `/health/../jobs` could pass a rule of the host application for `/jobs`.
