---
"@monque/core": major
---

Remove the deprecated `defaultConcurrency` and `maxConcurrency` options. Use `workerConcurrency` and `instanceConcurrency` instead, because 2.0 ignores the old names without a warning.
