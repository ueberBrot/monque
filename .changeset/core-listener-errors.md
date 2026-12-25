---
"@monque/core": major
"@monque/tsed": major
---

A listener that throws no longer makes a scheduler method reject. The `scheduler:error` event reports its error. Without a listener for `scheduler:error`, it becomes an uncaught exception.
