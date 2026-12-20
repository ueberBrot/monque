---
"@monque/core": minor
---

Each Effect operation now lists the errors it can return. Use `Effect.catchTag` to handle `InvalidCronError` from `schedule` or keep your existing `instanceof` checks.
