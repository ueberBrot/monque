---
"@monque/core": major
"@monque/effect": minor
"@monque/tsed": major
---

`defineJob()` connects a job name with the type or the schema of its payload. Every method that takes a job name also takes the definition, and TypeScript then checks the payload. A schema now belongs in `defineJob()`, so `register()` and `@Job` no longer have a `schema` option and throw a `WorkerRegistrationError` if you pass one.
