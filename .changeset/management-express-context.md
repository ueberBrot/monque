---
"@monque/management-express": major
---

The hooks receive `{ req, res }` as `context`, and the `context` option and the type parameter of `createManagementExpressRouter()` are gone. Read the user in the hook, for example `authorize: ({ context: { res } }) => res.locals.role === "operator"`. `openApi.serverUrl` is now a string and no longer a function, and `openApi.path` starts with a slash.
