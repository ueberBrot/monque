# @monque/management-effect

This package serves the [Management API](../management) of a Monque scheduler from an Effect HTTP server.
The hooks are Effects and can use the services of each request.

## Installation

```sh
bun add @monque/management-effect @monque/management @monque/effect @monque/core mongodb@7 effect@~4.2.1
```

Use Effect 4.2.1 or a later 4.2.x release. Install the
[same version](../management/README.md#compatibility) of every Monque package.

## Usage

`scheduler` comes from [@monque/effect](../effect). `CurrentIdentity` is a service of your application:

```ts
import { createManagementEffectLayer } from "@monque/management-effect";
import * as Effect from "effect/Effect";

const routes = createManagementEffectLayer({
  monque: scheduler,
  basePath: "/internal/management",
  context: () => CurrentIdentity,
  authorize: ({ context, action }) =>
    Effect.succeed(context.role === "operator" || action === "read"),
});
```

`routes` is a Layer. Combine it with your authentication middleware and serve it with
`HttpRouter.serve`. Your application provides the HTTP server and the platform services of Node.js or
Bun. The [Effect host example](../../examples/effect-host) shows a complete application.

The API does not authenticate requests. Protect the whole mount path, including the OpenAPI document.

The routes are `<basePath>/api/v1`, `<basePath>/rpc` and `<basePath>/openapi.json`. Without `basePath`, they start
at the root. To move the OpenAPI document, use
`openApi: { path: "/docs/openapi.json", serverUrl: "https://ops.example/management" }`.
`openApi: false` removes it.

## Hooks and scheduler

`context`, `authorize` and the payload serializers use the services, the scope and the span of the
request. The [other options](../management/README.md#usage) are the same as in `@monque/management`.

To expose only a part of the scheduler, pass an object with the methods that you want. A missing action
returns `403`. The Effects of the scheduler cannot need services.
