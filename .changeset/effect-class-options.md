---
"@monque/effect": patch
---

`MonqueScheduler.make()` and `MonqueScheduler.layer()` read options that a class instance has as getters. Before, they ignored them without a warning.
