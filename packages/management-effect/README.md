# @monque/management-effect

This package serves the [Management API](../management) of a Monque scheduler from an Effect HTTP server.
To add the browser interface, use [@monque/dashboard-effect](../dashboard-effect).

## Installation

```sh
bun add @monque/management-effect @monque/management @monque/effect @monque/core mongodb@7 effect@~4.2.1
```

Use Effect 4.2.1 or a later 4.2.x release. Install the
[same version](../management/README.md#compatibility) of every Monque package.

## Usage

```ts
import { createManagementEffectLayer } from "@monque/management-effect";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const Management = createManagementEffectLayer({
  monque: scheduler,
  basePath: "/monque",
  authorize: ({ action }) =>
    Effect.map(CurrentUser, ({ role }) => action === "read" || role === "operator"),
}).pipe(Layer.provide(authentication.layer));
```

`scheduler` comes from [@monque/effect](../effect). `authentication` is your own middleware from
`HttpRouter.middleware`, which rejects unknown users and provides the `CurrentUser` service. The API does
not authenticate requests.

Serve the Layer with `HttpRouter.serve`. The hooks are Effects and use the services, the scope and the span
of the request. To expose only a part of the scheduler, pass an object with the methods that you want.

The [Effect host example](../../examples/effect-host) is a complete application. See the
[Management API guide](https://ueberBrot.github.io/monque/management/surface/) for all options.
