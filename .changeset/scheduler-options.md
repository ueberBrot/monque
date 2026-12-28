---
"@monque/core": major
"@monque/tsed": major
---

Some options have new names, and others are gone. 2.0 ignores the old names without a warning, so search your code for them.

- `workerConcurrency` and `defaultConcurrency` are now `defaultWorkerConcurrency`.
- `maxConcurrency` is now `instanceConcurrency`.
- `maxRetries` is now `maxAttempts`, because it always counted the first attempt too. Keep your value, but replace `0` with `1`.
- `leaseDuration` replaces `lockTimeout`. It accepts 10 to 2,147,483,647 milliseconds, and the default is 5 minutes. A job can run longer than this.
- `statsCacheTtlMs` is now `statsCacheTtl`.
- `heartbeatInterval` is gone. The heartbeat runs after every tenth of `leaseDuration`, but at least every 30 seconds.
- `recoverStaleJobs` is gone. Every instance recovers the jobs of a crashed instance.
