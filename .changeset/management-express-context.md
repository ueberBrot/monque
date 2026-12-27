---
"@monque/management-express": major
---

The hooks receive `{ req, res }` as `context`, so the `context` option is gone. Read the user in the hook, for example `authorize: ({ context: { res } }) => res.locals.role === "operator"`.

- `createManagementExpressRouter()` has no type parameter anymore.
- `openApi.serverUrl` is a string and can no longer be a function. `openApi.path` must start with a slash.
- An action on selected jobs stops when the client disconnects.
- An Express application with this package no longer installs `effect`.
