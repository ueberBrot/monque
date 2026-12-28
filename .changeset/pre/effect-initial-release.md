---
"@monque/effect": minor
---

Initial release. Run Monque in an Effect application with a scoped scheduler, Effect workers and typed errors. You need Effect 4.2.1 or a later 4.2 release, and Node.js 22.24 or later.

- `MonqueScheduler` replaces the Effect API of `@monque/core` 1.x. Its methods return Effects, and they accept the definitions of `defineJob()`.
- A worker is an Effect. It can succeed with any value.
- `scheduler.events` is a stream of all scheduler events and replaces `monque.on()`.
- `withTransaction()` runs an Effect in a MongoDB transaction. The driver repeats it after a write conflict, and the errors of the Effect keep their types.
- Spans and metrics go to the `Tracer` and the metric registry of the Effect that makes the scheduler. Spans inside a worker are children of `monque.worker`.
