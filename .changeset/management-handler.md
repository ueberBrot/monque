---
"@monque/management": major
---

`createManagementHandler()` replaces `createManagementSurface()`, `createManagementRouter()` and `generateManagementOpenApiDocument()`. It returns one function that takes a `Request` and answers the HTTP API, the RPC API and the OpenAPI document. The options contain the `basePath`, and TypeScript requires the `context` of each request if your hooks need one. The types of the package no longer contain types of oRPC.
