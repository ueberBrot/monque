---
"@monque/core": major
---

`start()` returns a promise, so await it. `start()` and the first method that uses the database initialize the scheduler, so you can remove `initialize()`. Call it only before you add the first job in a transaction, because a transaction cannot create indexes.

- Handlers receive `{ signal }` as a second argument. It aborts when a job outlasts `shutdownTimeout`. If your code calls a `JobHandler` itself, pass a signal as well.
- `stop()` and `dispose()` wait for claims that are still on their way to MongoDB. A job whose handler did not start goes back to `pending` and uses no attempt. Before, it could stay in `processing` until its lease expired.
- `stop()` also waits for a running initialization, for at most `shutdownTimeout`.
- A second `stop()` waits for the running jobs like the first one. Before, it returned at once, so code that then closed the MongoDB client could lose the result of a job.
