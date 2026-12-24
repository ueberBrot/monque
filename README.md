<p align="center">
  <img src="assets/logo-with-text.svg" alt="Monque" width="800" />
</p>

<p align="center">
  <a href="https://github.com/ueberbrot/monque/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/ueberbrot/monque/ci.yml?branch=main&style=for-the-badge&label=CI" alt="CI status" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/github/license/ueberbrot/monque?style=for-the-badge&label=LICENSE" alt="ISC license" />
  </a>
</p>

Monque runs background jobs in Node.js applications using MongoDB. Schedule work, register
workers, and let multiple processes share a jobs collection. Add the Management API and
Dashboard to inspect jobs and control processing from your application.

[Documentation](https://ueberBrot.github.io/monque/) ·
[Getting started](https://ueberBrot.github.io/monque/getting-started/quick-start/) ·
[Dashboard setup](https://ueberBrot.github.io/monque/dashboard/express/)

## Packages

Start with `@monque/core`. The other packages add framework integration, an HTTP API,
or a browser dashboard around the same scheduler.

| Package                                                     | Use it to                                                                                     |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [@monque/core](./packages/core)                             | Enqueue jobs, register workers, and manage scheduling and execution.                          |
| [@monque/effect](./packages/effect)                         | Run a scoped scheduler and workers in an Effect application.                                  |
| [@monque/tsed](./packages/tsed)                             | Register workers with Ts.ED decorators and manage the scheduler through dependency injection. |
| [@monque/management](./packages/management)                 | Expose job queries and actions through an HTTP contract with authorization hooks and OpenAPI. |
| [@monque/management-express](./packages/management-express) | Mount the Management API in an Express application.                                           |
| [@monque/management-effect](./packages/management-effect)   | Mount the Management API in an Effect HTTP server.                                            |
| [@monque/dashboard](./packages/dashboard)                   | Use the prebuilt browser dashboard assets in a server integration.                            |
| [@monque/dashboard-express](./packages/dashboard-express)   | Serve the Dashboard from Express without a frontend build.                                    |
| [@monque/dashboard-effect](./packages/dashboard-effect)     | Serve the Dashboard through Effect HTTP routes.                                               |

For Express, mount both `@monque/management-express` and `@monque/dashboard-express`.
The first exposes your scheduler; the second serves the UI. Protect both with your
application's authentication middleware. See the [complete setup](https://ueberBrot.github.io/monque/dashboard/express/).

## Effect

Install `@monque/effect` to run Monque in an Effect application. Use
`MonqueEffect.layer(db, options, setup)` to initialize the scheduler, register Effect
Workers in setup, and start processing under one scope. Scope exit disposes the
scheduler; your application keeps ownership of MongoDB.

See the [Effect guide](https://ueberBrot.github.io/monque/integrations/effect/) for
dependency injection and Worker examples, or run the [complete Effect host](./examples/effect-host).

## Working with jobs

- **Schedule work:** enqueue immediately, choose a future date, or use a recurring cron
  schedule with a timezone. Submit batches with `enqueueMany()` or include job writes
  in your own MongoDB transaction.
- **Control execution:** set worker and instance concurrency, configure retries per worker,
  and pause or resume local processing without interrupting running jobs.
- **Validate payloads:** pass a Standard Schema compatible validator to a worker.
  The handler receives validated output, including schema transformations.
- **Recover interrupted work:** atomic claims coordinate workers across processes.
  Leases keep long-running jobs claimed and let surviving schedulers recover abandoned
  work. Change Streams wake workers, with polling as a fallback.
- **Inspect and operate:** browse jobs and worker policies, inspect failures and lease
  deadlines, and retry, cancel, reschedule, or delete jobs through the API or Dashboard.

Retries and recovery can run a job more than once. Keep handlers idempotent; claim
ownership protects stored job state, but cannot undo a handler's external side effects.
Pause and resume controls apply only to the scheduler instance receiving the request.

## Quick start

Install core and its MongoDB peer dependency:

```bash
bun add @monque/core mongodb
```

```typescript
import { Monque } from "@monque/core";
import { MongoClient } from "mongodb";

const client = await MongoClient.connect("mongodb://localhost:27017");
const monque = new Monque(client.db("myapp"));
await monque.initialize();

monque.register<{ message: string }>("log-message", async (job) => {
  console.log(job.data.message);
});
monque.start();

await monque.enqueue("log-message", { message: "Hello from Monque" });

async function shutdown() {
  await monque.dispose();
  await client.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
```

See the guides for [scheduling and transactions](https://ueberBrot.github.io/monque/core-concepts/jobs/),
[workers and validation](https://ueberBrot.github.io/monque/core-concepts/workers/),
[retry settings](https://ueberBrot.github.io/monque/core-concepts/retry/), and
[leases and recovery](https://ueberBrot.github.io/monque/advanced/heartbeat/).

## Requirements

- Node.js 22.12 or later.
- MongoDB Node.js driver `^6.22.0 || ^7.8.0`.
- MongoDB 4.4 or newer. Change Streams and transactions require a replica set or sharded cluster.
  Workers can use polling with a standalone MongoDB server.

## Development

Use Node.js 24 from [.node-version](./.node-version) and the Bun version in [package.json](./package.json).
Install the [Vite+ global CLI](https://viteplus.dev/guide/global-cli) and start Docker for the MongoDB tests.
Run these commands from the repository root.

```bash
vp install --frozen-lockfile
vp run check
vp run lint:semguard
vp run check:models
vp run check:tla
vp run test
vp run build
```

`vp run test` runs the unit and integration tests. To include CI scripts and Dashboard
browser tests, [set up MongoDB and Chromium](./apps/dashboard-dev/README.md#tests).
Then run `vp run test:all` from the repository root.

`vp run check:models` checks the Spock models. `vp run check:tla` checks retry delays,
queue summaries and dashboard permissions.

If the install reports an unsupported `@oxlint-tsgolint` version, move the root
`node_modules` directory aside. Run `vp install --frozen-lockfile` again.

### Update dependencies

Run `vp run deps:check` to list available updates. Run `vp run deps:update` to
choose updates in Taze and refresh `bun.lock`.

- Keep `@types/node` on the same major version as [.node-version](./.node-version).
- Keep all oRPC packages on the same beta.
- Update `playwright` and `@playwright/test` together. CI installs the matching Chromium build.
- Raise a minimum version only when a package needs a newer API or a fix.
  Test the minimum versions with `vp run verify:consumer` and [add a changeset](./.changeset/README.md).

### Documentation

The documentation site lives in [apps/docs](./apps/docs). Run `vp run @monque/docs#dev` to work on it locally.

## Inspired by

- [Agenda](https://github.com/agenda/agenda) and [Pulse](https://github.com/pulsecron/pulse): MongoDB job scheduling.
- [BullMQ](https://github.com/taskforcesh/bullmq): Redis job queues.
- [pg-boss](https://github.com/timgit/pg-boss) and [Graphile Worker](https://github.com/graphile/worker): PostgreSQL job queues.

## License

[ISC](./LICENSE) © Maurice de Bruyn
