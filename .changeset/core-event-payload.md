---
"@monque/core": patch
---

`job:complete` and `job:fail` no longer read the payload back from MongoDB, which makes jobs with large payloads faster. Their `job.data` is the object that the scheduler claimed. If your handler changes this object, the events show the change.
