---
"@monque/core": major
"@monque/effect": minor
---

`start()` returns a promise, so await it. `start()` and the first method that uses the database initialize the scheduler, so `initialize()` is optional. Call it before you add the first job in a transaction, because a transaction cannot create indexes. `stop()` also waits for a running initialization, at most for `shutdownTimeout`.
