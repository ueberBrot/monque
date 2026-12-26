---
"@monque/dashboard": patch
---

The page of a job loads if the address has an invalid `queueLimit` or `queueCursor`, for example `?queueLimit=500`. Before, it showed an error.
