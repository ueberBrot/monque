---
"@monque/core": patch
---

The scheduler opens another Change Stream if MongoDB ends the current one, for example at a failover or after the collection was dropped. Before, it noticed nothing and found jobs of other processes only with the safety poll, every 30 seconds by default.
