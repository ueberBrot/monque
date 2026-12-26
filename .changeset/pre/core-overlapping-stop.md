---
"@monque/core": patch
---

A second `stop()` waits for the running jobs like the first one. Before, it returned at once, so code that then closed the MongoDB client could lose the result of a job.
