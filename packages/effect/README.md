# @monque/effect

Run [Monque](../core) in an Effect application: a scoped scheduler service, Effect workers
and typed errors.

## Installation

```sh
bun add @monque/effect @monque/core effect@~4.2.1 mongodb@7
```

Use Effect 4.2.1 or a later 4.2.x release. Install the
[same version](../management/README.md#compatibility) of every Monque package.

## Usage

```ts
import { defineJob } from "@monque/core";
import { MonqueScheduler } from "@monque/effect";
import * as Effect from "effect/Effect";
import { MongoClient } from "mongodb";

const client = new MongoClient("mongodb://localhost:27017");

const mail = defineJob<{ to: string }>("mail");

const scheduler = MonqueScheduler.layer(client.db("app"), {}, (monque) =>
  monque.register(mail, (job) => Effect.log(`Sending mail to ${job.data.to}`)),
);

const program = Effect.gen(function* () {
  const monque = yield* MonqueScheduler;
  yield* monque.enqueue(mail, { to: "ada@example.com" });
  return yield* Effect.never;
}).pipe(Effect.provide(scheduler));
```

- `MonqueScheduler.layer(db, options, setup)` initializes the scheduler, runs `setup`, then starts
  processing. Leave out `setup` if you only enqueue jobs.
- Workers can use the services that are available in `setup`. Each attempt has its own scope.
- `monque.events` is a stream of all scheduler events.
- When the scope closes, the scheduler is disposed. Close your MongoDB client afterward.

See the [Effect guide](https://ueberBrot.github.io/monque/integrations/effect/) for services,
error handling, events and shutdown.
