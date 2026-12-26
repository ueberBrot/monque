---
"@monque/core": patch
---

If your instrumentation calls `dispose()` while `initialize()` starts, `dispose()` now waits until the initialization ended. Before, it could settle while a command to MongoDB still ran.
