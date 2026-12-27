# @monque/management-express

This package serves the [Management API](../management) of a Monque scheduler from an Express application.
To add the browser interface, use [@monque/dashboard-express](../dashboard-express).

## Installation

```bash
bun add @monque/management-express @monque/management @monque/core express@5 mongodb@7
```

You need Express 5.2.1 or a later 5.x release. Install the [same version](../management/README.md#compatibility) of every
Monque package.

## Usage

```typescript
import { createManagementExpressRouter } from "@monque/management-express";

app.use(
  "/monque",
  requireUser,
  createManagementExpressRouter({
    monque,
    authorize: ({ action, context: { res } }) =>
      action === "read" || res.locals["role"] === "operator",
  }),
);
```

`app` is your Express application, and `monque` is your scheduler. The router does not authenticate
requests. `requireUser` is your own middleware, which rejects unknown users and sets `res.locals`.

The router serves the HTTP API at `/monque/api/v1`, the RPC API of the Dashboard at `/monque/rpc` and the
OpenAPI document at `/monque/openapi.json`.

See the [Management API guide](https://ueberBrot.github.io/monque/management/surface/) for permissions,
hidden payloads, reverse proxies and all options.
