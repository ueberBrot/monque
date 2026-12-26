---
"@monque/core": major
---

`failReason` keeps the first 10,000 characters of an error message. Before, a very long message could make the document too large for MongoDB. The failure was then not stored, and the job ran again without end. The event `job:fail` still has the complete error.
