---
"@monque/tsed": major
---

The internal helpers `buildJobName`, `collectJobMetadata`, `getJobToken`, `resolveDatabase` and `validateDatabaseConfig`, the types `CollectedJobMetadata`, `InjectorFn` and `ProviderType`, and `ProviderTypes.CRON` are no longer exported. Remove these imports: `MonqueModule` finds decorated jobs and resolves the database from its configuration.
