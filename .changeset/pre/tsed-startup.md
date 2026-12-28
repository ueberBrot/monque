---
"@monque/tsed": major
---

Jobs start in the `$afterInit` hook, when the `$onInit` hooks of all providers are finished. If you call `injector().load()` yourself, without a Ts.ED platform, run `await $asyncEmit("$afterInit")` after it. Otherwise no job runs.

- The application does not start if its `mongodb` package and the driver of Mongoose have different major versions. Before, calls such as `getJob()` failed later. Install the major version that Mongoose uses.
- If `MonqueModule` cannot resolve the database, it throws a `MonqueError` instead of a `ConnectionError`. The message shows the name of a class token.
- `dbToken` can point to an open Mongoose connection. It accepts the classes `MongooseService` and `Connection` without a type assertion.
- A job controller with the scope `ProviderScope.REQUEST` can inject `DIContext`. Before, the application did not start.
