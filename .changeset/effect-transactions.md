---
"@monque/effect": minor
---

`withTransaction()` runs an Effect in a MongoDB transaction. The driver repeats it after a write conflict, and the errors of the Effect keep their types.
