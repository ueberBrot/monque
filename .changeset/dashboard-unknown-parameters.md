---
"@monque/dashboard": patch
---

The Jobs page and the page of a Queue View load if the address has a parameter that the Dashboard does not know, for example `utm_source`. An invalid value, for example `?limit=abc`, falls back to its default. Before, they showed an error.
