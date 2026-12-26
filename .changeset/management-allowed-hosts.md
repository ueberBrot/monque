---
"@monque/management": minor
"@monque/management-express": minor
"@monque/management-effect": minor
---

Add the `allowedHosts` option, which rejects requests to other host names with `403`. Without it, a website can reach a Management API without authentication on `localhost` or in an internal network from the browser of a visitor (DNS rebinding).
