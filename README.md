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

Monque runs background jobs in Node.js applications and stores them in MongoDB. You add jobs to a
collection, and workers in one or more processes run them. A Dashboard and a Management API show the jobs
and let you retry, cancel or change them.

[Documentation](https://ueberBrot.github.io/monque/) ·
[Getting started](https://ueberBrot.github.io/monque/getting-started/quick-start/) ·
[Dashboard setup](https://ueberBrot.github.io/monque/dashboard/express/)

## Packages

Start with `@monque/core`. The other packages connect the scheduler to a framework, an HTTP API or the
Dashboard. All packages have the same version.

| Package                                                     | Use it to                                                   |
| ----------------------------------------------------------- | ----------------------------------------------------------- |
| [@monque/core](./packages/core)                             | Add jobs, register workers and run the scheduler.           |
| [@monque/effect](./packages/effect)                         | Run the scheduler and its workers in an Effect application. |
| [@monque/tsed](./packages/tsed)                             | Register workers with decorators in a Ts.ED application.    |
| [@monque/management](./packages/management)                 | Read and change jobs over HTTP or RPC, with any framework.  |
| [@monque/management-express](./packages/management-express) | Serve the Management API from Express.                      |
| [@monque/management-effect](./packages/management-effect)   | Serve the Management API from an Effect HTTP server.        |
| [@monque/dashboard-express](./packages/dashboard-express)   | Serve the Dashboard from Express.                           |
| [@monque/dashboard-effect](./packages/dashboard-effect)     | Serve the Dashboard from an Effect HTTP server.             |
| [@monque/dashboard](./packages/dashboard)                   | Write your own adapter for the Dashboard.                   |

## Quick start

Install the core package and the MongoDB driver:

```bash
bun add @monque/core mongodb@7
```

```typescript
import { defineJob, Monque } from "@monque/core";
import { MongoClient } from "mongodb";

const client = await MongoClient.connect("mongodb://localhost:27017");
const monque = new Monque(client.db("myapp"));
await monque.initialize();

const logMessage = defineJob<{ message: string }>("log-message");

monque.register(logMessage, async (job) => {
  console.log(job.data.message);
});
monque.start();

await monque.enqueue(logMessage, { message: "Hello from Monque" });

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

## What it does

- Run a job now, at a later date or on a cron schedule with a timezone.
- Add many jobs in one call, or add a job in your own MongoDB transaction.
- Limit how many jobs run at the same time, for each worker and for each process.
- Retry failed jobs with a growing delay.
- Define a job once, and TypeScript checks its payload wherever you add or run it.
- Check the payload with a Standard Schema validator, for example Zod, before the handler runs.
- Run a job again if its process crashes.
- Pause and resume the workers of a process.

A job can run more than once, for example after a crash. Write handlers that are safe to repeat.

## Dashboard

For Express, mount `@monque/management-express` and `@monque/dashboard-express` in your application. Put
your authentication middleware before both. The
[Dashboard setup](https://ueberBrot.github.io/monque/dashboard/express/) shows a complete server.

## Effect

`@monque/effect` runs the scheduler and Effect Workers in a scope of your application. See the
[Effect guide](https://ueberBrot.github.io/monque/integrations/effect/) and the
[Effect host example](./examples/effect-host).

## Requirements

- Node.js 22.24 or later.
- MongoDB Node.js driver `^6.22.0 || ^7.8.0`.
- MongoDB 6.0 or later. A standalone server works, but Change Streams and transactions need a replica set or
  a sharded cluster.

## Development

Use Node.js 24 from [.node-version](./.node-version) and the Bun version in [package.json](./package.json).
Install the [Vite+ global CLI](https://viteplus.dev/guide/global-cli). The MongoDB tests need Docker. Run
these commands in the repository root:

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

`vp run check:models` checks the Spock models. `vp run check:tla` checks retry delays.

`vp run deepsec:changes` reviews your branch for security bugs with an AI agent. See the
[security scan](./.deepsec/README.md).

If the install reports an unsupported `@oxlint-tsgolint` version, move the root
`node_modules` directory aside. Run `vp install --frozen-lockfile` again.

### Update dependencies

Run `vp run deps:check` to list available updates. Run `vp run deps:update` to
choose updates in Taze and refresh `bun.lock`.

- Keep `@types/node` on version 22, the oldest Node.js version that Monque supports. The type check then
  reports each API that Node.js 22 does not have.
- Keep all oRPC packages on the same beta.
- Update `playwright` and `@playwright/test` together. CI installs the matching Chromium build.
- Raise a minimum version only when a package needs a newer API or a fix.
  Test the minimum versions with `vp run verify:consumer` and [add a changeset](./.changeset/README.md).

### Documentation

The documentation site is in [apps/docs](./apps/docs). `vp run @monque/docs#dev` starts it on your computer.

## Inspired by

- [Agenda](https://github.com/agenda/agenda) and [Pulse](https://github.com/pulsecron/pulse): MongoDB job scheduling.
- [BullMQ](https://github.com/taskforcesh/bullmq): Redis job queues.
- [pg-boss](https://github.com/timgit/pg-boss) and [Graphile Worker](https://github.com/graphile/worker): PostgreSQL job queues.

## License

[ISC](./LICENSE) © Maurice de Bruyn
