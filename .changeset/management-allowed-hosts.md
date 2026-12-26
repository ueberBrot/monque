---
"@monque/management": minor
"@monque/management-express": minor
"@monque/management-effect": minor
---

Add the `allowedHosts` option, which rejects requests to other host names with `403`. Set it if your Management API runs without authentication on `localhost` or in an internal network. Otherwise, a website can reach it from the browser of a visitor (DNS rebinding).
