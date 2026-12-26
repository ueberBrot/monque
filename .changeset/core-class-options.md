---
"@monque/core": patch
---

`register()` and `now()` read options that a class instance has as getters. Before, they ignored them without a warning, so a worker ran with the default concurrency, and `now()` could store a job outside its transaction. `now()` reads only `priority` and `session`, as its type says.
