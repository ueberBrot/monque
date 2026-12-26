---
"@monque/core": patch
---

If you change the `jobRetention` object after you created the scheduler, the change has no effect. Before, the scheduler used the new values without a check, and an invalid age could delete finished jobs too early.
