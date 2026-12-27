# @monque/management

This package serves an HTTP API for the jobs of a [Monque](../core) scheduler. Clients can read jobs, run
actions on them and pause workers. The [Dashboard](../dashboard) uses it too.

Use this package directly if your framework has the standard `Request` and `Response`, for example Hono,
Next.js or `Bun.serve`. There are adapters for [Express](../management-express) and
[Effect](../management-effect).

## Installation

```bash
bun add @monque/management @monque/core mongodb@7
```

## Usage

```typescript
import { createManagementHandler } from "@monque/management";

const handleManagement = createManagementHandler<{ role: string }>({
  monque,
  basePath: "/monque",
  authorize: ({ action, context }) => action === "read" || context.role === "operator",
});

export async function handleRequest(request: Request, session: { role: string }) {
  const response = await handleManagement(request, { context: session });

  return response ?? new Response("Not found", { status: 404 });
}
```

The handler does not authenticate requests. Authenticate each request first, and pass the user as `context`.

It serves the HTTP API at `/monque/api/v1`, the RPC API of the Dashboard at `/monque/rpc` and the OpenAPI
document at `/monque/openapi.json`. It returns `undefined` for every other request.

## Documentation

- [Management API](https://ueberBrot.github.io/monque/management/surface/): permissions, hidden payloads,
  reverse proxies and all options
- [HTTP API](https://ueberBrot.github.io/monque/management/http-api/): endpoints, parameters, errors and the
  TypeScript client

## Compatibility

All `@monque/*` packages have one version. Upgrade them together.

Use the MongoDB driver in the `^6.22.0` or `^7.8.0` range. The Effect packages need Effect 4.2.1 or a later
4.2.x release.

`@monque/management/contract` uses types of oRPC 2, which is a beta version. It can change in a minor
release.
