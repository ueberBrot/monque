---
"@monque/core": major
"@monque/dashboard": major
"@monque/dashboard-effect": major
"@monque/dashboard-express": major
"@monque/effect": major
"@monque/management": major
"@monque/management-effect": major
"@monque/management-express": major
"@monque/tsed": major
---

`import` and `require()` now load the same copy of each package in Node.js. Before, an application that used both had two copies, so an `instanceof` check failed for an error of the other copy, and a job that failed with its `NonRetryableError` was retried. `require()` now returns a module whose exports are read-only, so a test cannot replace them.
