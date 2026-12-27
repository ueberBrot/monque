# @monque/dashboard-express

This package serves the [Monque Dashboard](../dashboard) from an Express application. It contains the
built files, so you need no frontend build. [View screenshots](../dashboard/README.md#screenshots).

## Installation

```bash
bun add @monque/dashboard-express @monque/management-express @monque/management @monque/core express@5 mongodb@7
```

You need Node.js 22.24 or later, and Express 5.2.1 or a later 5.x release.

## Usage

The Dashboard gets its data from the [Management API](../management-express), so mount both routers:

```typescript
import { createDashboardExpressRouter } from "@monque/dashboard-express";
import { createManagementExpressRouter } from "@monque/management-express";

app.use(
  "/monque",
  requireOperator,
  createManagementExpressRouter({ monque }),
  createDashboardExpressRouter({ pollingIntervalMs: 15_000 }),
);
```

`app` is your Express application, and `monque` is your scheduler. The routers do not authenticate
requests. `requireOperator` is your own middleware, which rejects everybody who is not allowed to use the
Dashboard.

Open `/monque` in your browser.

## Options

| Option              | Meaning                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiBaseUrl`        | Path or URL of the Management API, if it is not mounted at the same path. It can be a function `({ req, res }) => string`.                                     |
| `pollingIntervalMs` | Time between two refreshes in milliseconds. Without it, the pages do not refresh alone.                                                                        |
| `frameAncestors`    | Origins of other websites that may [show the Dashboard in a frame](https://ueberBrot.github.io/monque/dashboard/configuration/#show-the-dashboard-in-a-frame). |

See the [guide](https://ueberBrot.github.io/monque/dashboard/express/) for permissions, and the
[configuration](https://ueberBrot.github.io/monque/dashboard/configuration/) for reverse proxies, caching
and problems.
