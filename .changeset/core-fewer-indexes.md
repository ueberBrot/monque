---
"@monque/core": major
---

`initialize()` creates three fewer indexes, which makes writes cheaper: `name_1_status_1`, `lastHeartbeat_1_status_1` and `status_1_lockedAt_1_lastHeartbeat_1`. Existing collections keep them until you drop them.
