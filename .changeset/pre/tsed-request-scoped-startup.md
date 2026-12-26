---
"@monque/tsed": patch
---

A job controller with the scope `ProviderScope.REQUEST` can inject `DIContext`. The application did not start before, because `MonqueModule` also created an instance of the controller without a job.
