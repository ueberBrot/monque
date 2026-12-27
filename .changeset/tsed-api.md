---
"@monque/tsed": major
---

The API is smaller. These parts changed or are gone:

- `MonqueService.getJob()` returns `null` for an invalid ID. Before, it threw a `MonqueError`.
- Use `WorkerOptions` of `@monque/core` instead of `JobDecoratorOptions`.
- `JobStore` no longer has the field `type`, which was always `"controller"`.
- If a subclass of `MonqueModule` calls or overrides `registerJobs()`, use `registerJobs(monque)`.
- `buildJobName`, `collectJobMetadata`, `getJobToken`, `resolveDatabase`, `validateDatabaseConfig`, `CollectedJobMetadata`, `InjectorFn`, `ProviderType` and `ProviderTypes.CRON` are gone. `MonqueModule` does their work.
