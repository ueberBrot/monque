---
"@monque/tsed": major
---

The internal helpers `buildJobName`, `collectJobMetadata`, `getJobToken`, `resolveDatabase` and `validateDatabaseConfig`, and the types `CollectedJobMetadata` and `InjectorFn`, are no longer exported. Remove these imports: `MonqueModule` finds decorated jobs and resolves the database from its configuration.
