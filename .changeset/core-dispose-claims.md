---
"@monque/core": patch
---

`dispose()` now waits for claims that are still on their way to MongoDB. Before, closing the MongoDB client right after it could leave a job in `processing` until its lease expired.
