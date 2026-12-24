---
"@monque/core": major
---

The Effect API moved to the new `@monque/effect` package: `@monque/core/effect`, `monque.effects`, `Monque.scoped()` and the `MonqueEffect` export of `@monque/core` are gone. Use `MonqueEffect.make()` instead of `Monque.scoped()`, and call operations on the scheduler that it returns, also in the `setup` callback of `MonqueEffect.layer()`.
