---
"@monque/core": patch
---

If a subclass overrides `stop()` and it throws at once, `dispose()` still ends the scheduler and rejects with this error. Before, it threw, and every later call of `dispose()` waited forever.
