---
"@monque/core": patch
---

`register()` reads options that a class instance has as getters. Before, it ignored them without a warning, so a worker ran with the default concurrency.
