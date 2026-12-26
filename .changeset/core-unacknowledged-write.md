---
"@monque/core": patch
---

If MongoDB does not acknowledge the write of a job with a `uniqueKey`, for example with write concern `w: 0`, the `ConnectionError` now has a `cause`.
