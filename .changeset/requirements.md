---
"@monque/core": major
"@monque/dashboard": major
"@monque/dashboard-effect": major
"@monque/dashboard-express": major
"@monque/management": major
"@monque/management-effect": major
"@monque/management-express": major
"@monque/tsed": major
---

All Monque packages now have the same version, so upgrade them together. The [upgrade guide](https://ueberBrot.github.io/monque/getting-started/upgrade-to-2/) describes each step.

- You need Node.js 22.24 or later. Older versions of Node.js 22 have known security problems.
- `import` and `require()` now load the same copy of each package in Node.js. Before, an application that used both had two copies. An `instanceof` check then failed for an error of the other copy, and a job that failed with its `NonRetryableError` ran again.
- The exports of a module that you load with `require()` are read-only, so a test cannot replace them.
