# @monque/dashboard-effect

This package serves the [Monque Dashboard](../dashboard) from an Effect HTTP server. It includes the built
files.

The Dashboard needs the Management API. Mount it with [@monque/management-effect](../management-effect).

## Installation

```sh
bun add @monque/dashboard-effect effect@~4.2.1
```

Use Effect 4.2.1 or a later 4.2.x release. See [compatibility](../management/README.md#compatibility).

## Usage

`Authentication` and `PlatformServices` are Layers of your application:

```ts
import { createDashboardEffectLayer } from "@monque/dashboard-effect";
import { HttpRouter } from "effect/http";
import * as Layer from "effect/Layer";

const Dashboard = createDashboardEffectLayer({
  basePath: "/ops/dashboard",
  apiBaseUrl: "/ops/control",
  pollingIntervalMs: 15_000,
}).pipe(Layer.provide(Authentication.layer), HttpRouter.provideRequest(PlatformServices));
```

| Option              | Meaning                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath`          | Mount path of the Dashboard. The Management API needs another path.                                                                                            |
| `apiBaseUrl`        | Mount path or URL of the Management API. If it depends on the request, pass an Effect.                                                                         |
| `pollingIntervalMs` | Time between two refreshes in milliseconds. Without it, the Dashboard refreshes only when the user asks for it.                                                |
| `frameAncestors`    | Origins of other websites that may [show the Dashboard in a frame](https://ueberbrot.github.io/monque/dashboard/configuration/#show-the-dashboard-in-a-frame). |

The routes do not authenticate requests. Protect the Dashboard and the Management API with the same
middleware. Create it with `HttpRouter.middleware`.

The routes read files, so provide the `FileSystem`, `Path` and `HttpPlatform` services of Node.js or Bun.
`HttpServer.layerServices` does not work here, because its file system is empty.

The [Effect host example](../../examples/effect-host) shows a complete application.
