---
"@monque/core": minor
---

Each native Effect operation now lists its errors. Use `Effect.catchTag` to handle a specific failure, such as `InvalidCronError` from `schedule`, or keep your existing `instanceof` checks.
