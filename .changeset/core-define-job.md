---
"@monque/core": minor
"@monque/effect": minor
"@monque/tsed": minor
---

`defineJob()` connects a job name with the type or the schema of its payload. Pass the definition instead of the name to `register()`, `enqueue()`, `enqueueMany()`, `now()`, `schedule()` and the `@Job` decorator of Ts.ED, and TypeScript checks the payload everywhere. The schema of a definition belongs in `defineJob()`. TypeScript rejects a `schema` in the options of `register()` or `@Job` next to a definition.
