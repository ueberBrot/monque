---
"@monque/management-express": major
---

The hooks receive `{ req, res }` as `context`, so the `context` option is gone and throws a `TypeError`. Read the user in the hook, for example `authorize: ({ context: { res } }) => res.locals.role === "operator"`.

- `createManagementExpressRouter()` and `ManagementExpressRouterOptions` have no type parameter anymore.
- `ManagementExpressContext` replaces the type `ManagementExpressContextInput`, and `ManagementOpenApiOptions` of `@monque/management` replaces `ManagementExpressOpenApiOptions`. `ManagementExpressContextFactory` and `ManagementExpressOpenApiServerUrl` are gone.
- `openApi.serverUrl` is a string and can no longer be a function. `openApi.path` must start with a slash.
- An action on selected jobs stops when the client disconnects.
- An Express application with this package no longer installs `effect`.
