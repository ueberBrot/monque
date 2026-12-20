---
"@monque/core": patch
---

If Monque rejects a cron expression, timezone, cursor or priority, read `cause` to see the original error. MongoDB aggregation timeouts also expose the original error through `cause`.
