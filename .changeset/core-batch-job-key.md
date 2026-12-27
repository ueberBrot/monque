---
"@monque/core": major
"@monque/tsed": major
---

The jobs of `enqueueMany()` have a `job` instead of a `name`. It is a definition or a name. The first type parameter of `EnqueueJob` is now the type of `job`, and the second one is the payload, so `EnqueueJob<Payload>` becomes `EnqueueJob<string, Payload>`.
