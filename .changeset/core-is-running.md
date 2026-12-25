---
"@monque/core": major
"@monque/tsed": major
"@monque/management": major
"@monque/management-effect": major
---

`isHealthy()` is now `isRunning()`. It tells whether the scheduler is started and does not ask MongoDB. The health response of the Management API contains `scheduler.running` instead of `scheduler.healthy`.
