---
"@monque/management": patch
---

The result of an action on one job contains no payload, failure reason or unique key if `authorize` denies `read`. Before, a user who could only run actions received them.
