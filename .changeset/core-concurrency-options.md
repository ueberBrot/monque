---
"@monque/core": major
"@monque/tsed": major
---

The `workerConcurrency` option is now `defaultWorkerConcurrency`. The deprecated `defaultConcurrency` and `maxConcurrency` are gone, use `defaultWorkerConcurrency` and `instanceConcurrency`. 2.0 ignores the old names without a warning.
