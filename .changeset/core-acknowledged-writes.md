---
"@monque/core": major
---

`new Monque(db)` throws a `MonqueError` if the write concern of the database is `w: 0`. Before, workers claimed jobs with it but never ran them, and each `enqueue()` with a `uniqueKey` failed. This also applies to processes that only enqueue jobs. Pass the same database with another write concern.
