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

This branch contains Monque 2.0, which is not released yet. The public documentation and the `latest` packages
belong to `@monque/core` 1.22. Their source is on
[release/1.x](https://github.com/ueberBrot/monque/tree/release/1.x). The guides for 2.0 are at
[/monque/next/](https://ueberBrot.github.io/monque/next/).

[Documentation](https://ueberBrot.github.io/monque/) ·
[Quick start](https://ueberBrot.github.io/monque/getting-started/quick-start/) ·
[Dashboard](https://ueberBrot.github.io/monque/dashboard/express/)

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

const logMessage = defineJob<{ message: string }>("log-message");

monque.register(logMessage, async (job) => {
  console.log(job.data.message);
});
await monque.start();

await monque.enqueue(logMessage, { message: "Hello from Monque" });

async function shutdown() {
  await monque.dispose();
  await client.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
```

## What it does

- Run a job [now or later](https://ueberBrot.github.io/monque/core-concepts/jobs/), or on a
  [cron schedule](https://ueberBrot.github.io/monque/core-concepts/scheduling/) with a timezone.
- Define a job once, and TypeScript checks its payload wherever you add or run it. A
  [schema](https://ueberBrot.github.io/monque/core-concepts/workers/#check-the-payload), for example from Zod,
  checks it before the worker runs.
- Add a job in [your own MongoDB transaction](https://ueberBrot.github.io/monque/core-concepts/jobs/#add-jobs-in-a-transaction).
- [Retry](https://ueberBrot.github.io/monque/core-concepts/retry/) failed jobs with a growing delay.
- Run a job again if [its process crashes](https://ueberBrot.github.io/monque/advanced/heartbeat/).
- See and change jobs in a [Dashboard](https://ueberBrot.github.io/monque/dashboard/express/).

A job can run more than once, for example after a crash. Write workers that are
[safe to repeat](https://ueberBrot.github.io/monque/core-concepts/jobs/#write-handlers-that-are-safe-to-repeat).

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
vp run test
vp run build
```

`vp run test` runs the unit and integration tests. To include CI scripts and Dashboard
browser tests, [set up MongoDB and Chromium](./apps/dashboard-dev/README.md#tests).
Then run `vp run test:all` from the repository root.

`vp run check:models` checks the Spock models.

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

The public site shows two versions:

| Address         | Until `2.0.0` is out | After `2.0.0`      |
| --------------- | -------------------- | ------------------ |
| `/monque/`      | 1.x, `release/1.x`   | 2.x, `main`        |
| `/monque/next/` | 2.0, `main`          | not used           |
| `/monque/v1/`   | not used             | 1.x, `release/1.x` |

Each release from `main` publishes both versions. After a 1.x release or a correction of the docs, publish them by
hand:

```bash
gh workflow run deploy-docs.yml --ref main
```

## Inspired by

- [Agenda](https://github.com/agenda/agenda) and [Pulse](https://github.com/pulsecron/pulse): MongoDB job scheduling.
- [BullMQ](https://github.com/taskforcesh/bullmq): Redis job queues.
- [pg-boss](https://github.com/timgit/pg-boss) and [Graphile Worker](https://github.com/graphile/worker): PostgreSQL job queues.

## License

[ISC](./LICENSE) © Maurice de Bruyn
