---
"@monque/core": patch
---

If a job handler freezes its `signal`, `dispose()` still aborts the other handlers. Before, they were not aborted, and `dispose()` rejected.
