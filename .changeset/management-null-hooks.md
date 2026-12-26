---
"@monque/management": patch
"@monque/management-express": patch
"@monque/management-effect": patch
---

The Management API throws a `TypeError` at the start if `authorize`, `readOnly`, `allowedHosts` or a serializer option is `null`. Before, it treated `null` as a missing option, so `authorize: null` could allow every action.
