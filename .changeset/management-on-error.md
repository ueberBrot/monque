---
"@monque/management": minor
"@monque/management-express": minor
"@monque/management-effect": minor
---

If a hook or the scheduler fails, the Management API writes the error to the console. Before, the client got `500` and the cause was lost. Use the new option `onError` for your own logger. `@monque/management-effect` logs the error with `Effect.logError`.
