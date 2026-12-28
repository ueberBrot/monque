---
"@monque/core": major
"@monque/tsed": major
---

Define a job once with `defineJob()`. A definition connects the name of a job with the type or the schema of its payload. Every method that takes a job name also takes a definition, and TypeScript then checks the payload.

- A schema now belongs in `defineJob()`. If you still pass the option `schema` to `register()` or `@Job`, the registration throws a `WorkerRegistrationError`. `WorkerOptions` no longer has a type parameter.
- With `@monque/tsed`, the name in a definition is the full name, so include the namespace of the controller.
- In `enqueueMany()`, a job has the field `job` instead of `name`. Its value is a definition or a name.
- `EnqueueJob<Payload>` is now `EnqueueJob<string, Payload>`.
- The new function `isJobOf(job, definition)` of `@monque/core` tells TypeScript the payload of a job, for example in an event listener.
