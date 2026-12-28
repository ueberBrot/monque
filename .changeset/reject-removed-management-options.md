---
"@monque/management-effect": major
"@monque/management-express": major
---

The Management adapters throw a `TypeError` for the removed option `context`, and `@monque/management-effect` also for `prefix`. `2.0.0-next.0` ignored them without a warning. An ignored `prefix` put the API at the root, where a rule for the old path did not protect it.
