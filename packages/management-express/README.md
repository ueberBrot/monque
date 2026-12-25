# @monque/management-express

This package serves the [Management API](../management) of a Monque scheduler from an Express application.
Clients can read jobs, run job actions and pause processing.

To add the browser interface, use [@monque/dashboard-express](../dashboard-express).

## Installation

```bash
bun add @monque/management-express @monque/management @monque/core express mongodb@7
```

Install the [same version](../management/README.md#compatibility) of every Monque package. Use `express` in
the `^5.2.1` range and `mongodb` in the `^6.22.0` or `^7.8.0` range.

## Mount the API

`app` is your Express application, and `monque` is your initialized scheduler:

```typescript
import { createManagementExpressRouter } from "@monque/management-express";

app.use("/ops", createManagementExpressRouter({ monque, readOnly: true }));
```

The router serves these paths below its mount path:

| Path            | Content              |
| --------------- | -------------------- |
| `/api/v1`       | HTTP API             |
| `/rpc`          | RPC API              |
| `/openapi.json` | The OpenAPI document |

With `readOnly: true`, all actions return `403`. Remove the option to allow actions.

## Authentication and authorization

The router does not authenticate requests. Mount your authentication middleware before it:

```typescript
app.use("/ops", requireOperator);
app.use(
  "/ops",
  createManagementExpressRouter<{ role: string }>({
    monque,
    context: ({ res }) => ({ role: String(res.locals["role"]) }),
    authorize: ({ action, context }) => action === "read" || context.role === "operator",
  }),
);
```

`requireOperator` is your own middleware. In this example it stores the role of the user in `res.locals`.
Do not read the role from a request header, because a client can set it.

The router accepts all options of the [Management API](../management/README.md#usage).

## OpenAPI

The document names the mount path as the server URL. To change the path of the document or the server URL,
use `openApi`:

```typescript
app.use(
  "/internal/management",
  createManagementExpressRouter({
    monque,
    openApi: {
      path: "/docs/openapi.json",
      serverUrl: "https://ops.example.com/internal/management",
    },
  }),
);
```

`openApi: false` removes the route.
