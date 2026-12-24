---
"@monque/core": major
---

Job handlers receive `{ signal }` as a second argument, and `dispose()` aborts it when a job outlasts `shutdownTimeout`. If your code calls a `JobHandler` itself, pass a signal as well.
