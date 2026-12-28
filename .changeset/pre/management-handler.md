---
"@monque/management": major
---

`createManagementHandler()` replaces `createManagementSurface()`, `createManagementRouter()` and `generateManagementOpenApiDocument()`. It returns one function that takes a `Request` and answers the HTTP API, the RPC API and the OpenAPI document.

- The options contain the `basePath`. TypeScript requires the `context` of each request if your hooks need one.
- Import the API schemas, their types and `managementContract` from `@monque/management/contract`.
- `@monque/management` no longer installs `effect`. The functions that start with `createNative` are gone. For Effect, use `@monque/management-effect`.
- The types `ManagementRouter`, `ManagementSurface` and `ManagementOpenApiContext` are gone. Use `ManagementHandler` and `ManagementRequestOptions`. The types of the main entry no longer contain types of oRPC.
