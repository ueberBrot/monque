---
"@monque/tsed": major
---

`@Job(definition, options)` reads worker options that a class instance has as getters. Before, it ignored them without a warning. `JobMetadata` is now a union type: a job from a definition has this `definition`, and its `opts` have no `schema`.
