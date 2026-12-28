---
"@monque/management": major
"@monque/management-effect": major
"@monque/management-express": major
---

The Management API throws a `TypeError` for removed options. `2.0.0-next.0` ignored them without a warning.

- `@monque/management` and `@monque/management-effect` reject `prefix`. The ignored option put the API at the root, where a rule for the old path did not protect it.
- `@monque/management-effect` and `@monque/management-express` reject `context`.
