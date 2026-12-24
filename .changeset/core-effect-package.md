---
"@monque/core": major
---

The Effect API moved from `@monque/core/effect` to the new `@monque/effect` package. Replace `Monque.scoped()` with `MonqueEffect.make()`, and call operations on the scheduler itself instead of `monque.effects`, also in the `setup` callback of `MonqueEffect.layer()`.
