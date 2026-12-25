# @monque/dashboard-express

This package serves the [Monque Dashboard](../dashboard) from an Express application. It includes the
built files, so you do not need a frontend build or React.

[View screenshots](../dashboard/README.md#screenshots).

## Installation

```bash
bun add @monque/dashboard-express @monque/management-express @monque/management @monque/core express mongodb@7
```

You need Node.js 22.24 or later and Express in the `^5.2.1` range.

## Usage

The Dashboard needs the Management API, so mount both routers:

```typescript
import { Monque } from "@monque/core";
import { createDashboardExpressRouter } from "@monque/dashboard-express";
import { createManagementExpressRouter } from "@monque/management-express";
import express from "express";
import { MongoClient } from "mongodb";

const client = await MongoClient.connect("mongodb://localhost:27017");
const monque = new Monque(client.db("my-app"));
await monque.initialize();
monque.start();

const app = express();

app.use("/ops", createManagementExpressRouter({ monque }));
app.use(
  "/ops/dashboard",
  createDashboardExpressRouter({
    apiBaseUrl: "/ops",
    pollingIntervalMs: 15_000,
  }),
);

app.listen(3000);
```

Open `http://localhost:3000/ops/dashboard`.

See the [core README](../core/README.md) to register workers and to stop the scheduler.

## Authentication

The example lets everybody in. Mount your authentication middleware before both routers:

```typescript
app.use("/ops", requireOperator);
```

`requireOperator` is your own middleware. Here it protects the Dashboard, the API and the OpenAPI document,
because all of them are below `/ops`. If you use two separate paths, protect both. The browser sends the
session cookie with each request.

To control which actions a user can run, use the `context` and `authorize` options of the
[Management router](../management-express/README.md#authentication-and-authorization). For a Dashboard
without actions, set `readOnly: true` there.

## Options

| Option              | Meaning                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiBaseUrl`        | Mount path or URL of the Management router. If it depends on the request, pass a function `({ req, res }) => string`. It can be async.                         |
| `pollingIntervalMs` | Time between two refreshes in milliseconds. Without it, the Dashboard refreshes only when the user asks for it.                                                |
| `frameAncestors`    | Origins of other websites that may [show the Dashboard in a frame](https://ueberbrot.github.io/monque/dashboard/configuration/#show-the-dashboard-in-a-frame). |

The Dashboard reads its own path from the Express mount.

## Compression

The router does not compress files. Use gzip or Brotli in your reverse proxy, or mount a compression
middleware before the router.

The router sets the cache headers. Browsers keep the fingerprinted files and load the HTML again for each
visit. Do not cache the HTML in a proxy.
