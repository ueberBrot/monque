---
"@monque/core": patch
---

`dispose()` works if a subclass overrides `stop()` and it throws, rejects or waits. From the call on, no other job starts, running handlers keep the `shutdownTimeout`, and a failed `stop()` rejects the disposal after its last step. Before, jobs could still start, and after a `stop()` that threw at once, every later `dispose()` waited forever.
