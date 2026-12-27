---
"@monque/core": minor
"@monque/dashboard": minor
"@monque/dashboard-effect": minor
"@monque/dashboard-express": minor
"@monque/effect": minor
"@monque/management": minor
"@monque/management-effect": minor
"@monque/management-express": minor
"@monque/tsed": minor
---

`import` and `require()` now load the same copy of each package in Node.js. Before, an application that used both had two copies, so an `instanceof` check failed for an error of the other copy, and a job that failed with its `NonRetryableError` was retried.
