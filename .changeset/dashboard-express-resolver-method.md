---
"@monque/dashboard-express": patch
---

`apiBaseUrl` can be a method that uses `this`, for example of a class instance. Before, each page request failed with a 500.
