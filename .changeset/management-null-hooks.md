---
"@monque/management": patch
"@monque/management-effect": patch
---

If `authorize`, `serializePayload` or `serializeText` is `null`, the API answers `500`. Before, `authorize: null` allowed every action, and the other two returned the original values.
