# @monque/dashboard-effect

This package serves the [Monque Dashboard](../dashboard) from an Effect HTTP server. It includes the built
files.

The Dashboard needs the Management API. Mount it with [@monque/management-effect](../management-effect).

## Installation

```sh
bun add @monque/dashboard-effect @monque/management-effect @monque/management @monque/effect @monque/core effect@~4.2.1 @effect/platform-node@~4.2.1 mongodb@7
```

Use Effect 4.2.1 or a later 4.2.x release. See [compatibility](../management/README.md#compatibility).

## Usage

```ts
import { NodeHttpServer } from "@effect/platform-node";
import { createDashboardEffectLayer } from "@monque/dashboard-effect";
import { createManagementEffectLayer } from "@monque/management-effect";
import { HttpRouter } from "effect/http";
import * as Layer from "effect/Layer";

const Operations = Layer.mergeAll(
  createManagementEffectLayer({ monque: scheduler, basePath: "/monque/api" }),
  createDashboardEffectLayer({
    basePath: "/monque/dashboard",
    apiBaseUrl: "/monque/api",
    pollingIntervalMs: 15_000,
  }),
).pipe(
  Layer.provide(authentication.layer),
  HttpRouter.provideRequest(NodeHttpServer.layerHttpServices),
);
```

`scheduler` comes from [@monque/effect](../effect). The routes do not authenticate requests. `authentication` is
your own middleware from `HttpRouter.middleware`, which rejects everybody who is not allowed to use the
Dashboard. Serve the Layer with `HttpRouter.serve`.

On Bun, use `BunHttpServer` from `@effect/platform-bun`. `HttpServer.layerServices` does not work here,
because its file system is empty.

| Option              | Meaning                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`          | Mount path of the Dashboard. The Management API needs another path.                                                                                            |
| `apiBaseUrl`        | Mount path or URL of the Management API. If it depends on the request, pass an Effect.                                                                         |
| `pollingIntervalMs` | Time between two refreshes in milliseconds. Without it, the Dashboard refreshes only when the user asks for it.                                                |
| `frameAncestors`    | Origins of other websites that may [show the Dashboard in a frame](https://ueberbrot.github.io/monque/dashboard/configuration/#show-the-dashboard-in-a-frame). |

The [Effect host example](../../examples/effect-host) is a complete application. See the
[guide](https://ueberBrot.github.io/monque/dashboard/setup/) for permissions.
