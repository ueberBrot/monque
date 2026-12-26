---
"@monque/tsed": patch
---

Each job now runs in its own `DIContext`, also when an HTTP request or another job adds it. Before, `context()` and `inject()` in a job could return the context and the request-scoped services of a request, even of another user.
