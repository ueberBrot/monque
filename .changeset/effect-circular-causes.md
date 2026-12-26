---
"@monque/effect": patch
---

`withTransaction()` no longer blocks the process if the Effect fails with an error whose causes form a circle, such as an error that is its own cause.
