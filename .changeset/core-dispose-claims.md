---
"@monque/core": patch
---

`stop()` and `dispose()` now wait for claims that are still on their way to MongoDB. Before, closing the MongoDB client right after `dispose()` could leave a job in `processing` until its lease expired.
