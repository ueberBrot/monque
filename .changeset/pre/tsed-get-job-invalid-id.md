---
"@monque/tsed": major
---

`MonqueService.getJob()` returns `null` for an invalid ID, like `Monque.getJob()`. It threw a `MonqueError` before: check for `null` instead of catching the error.
