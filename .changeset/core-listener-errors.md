---
"@monque/core": major
"@monque/tsed": major
---

A listener that throws no longer makes a scheduler method reject. The other listeners still run, and the `scheduler:error` event reports the error, also if the promise of an async listener rejects. Without a listener for `scheduler:error`, it becomes an uncaught exception.
