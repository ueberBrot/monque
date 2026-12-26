---
"@monque/tsed": major
---

`JobStore` no longer has the field `type`. It was always `"controller"`, so remove the code that reads it.
