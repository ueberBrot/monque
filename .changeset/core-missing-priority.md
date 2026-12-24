---
"@monque/core": major
---

`initialize()` no longer adds a priority to jobs that were created before 1.18. Start 1.22 once before you upgrade, otherwise these jobs run after all others.
