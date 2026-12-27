---
"@monque/core": major
---

`@monque/core` is plain TypeScript and no longer installs `effect`. The Effect API is now in the new package `@monque/effect`.

- `@monque/core/effect`, `MonqueEffect` and `monque.effects` are gone.
- Use `MonqueScheduler.make()` instead of `Monque.scoped()`, and `MonqueSchedulerOptions` instead of `MonqueEffectOptions`.
- Call the operations on the scheduler that `make()` returns, also in the `setup` callback of `MonqueScheduler.layer()`.
