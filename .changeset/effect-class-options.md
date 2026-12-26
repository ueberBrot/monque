---
"@monque/effect": patch
---

`MonqueScheduler.make()` and `MonqueScheduler.layer()` read options that a class instance has as getters. Before, they ignored them without a warning. They always use the `Clock` of the Effect, also if the options have a `clock` that their type does not allow.
