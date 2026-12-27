# @monque/core

Run background jobs in Node.js using MongoDB. Register workers, submit jobs, and share
one jobs collection across multiple processes. Monque uses the native MongoDB driver
and can reuse your application's connection.

## Installation

```bash
bun add @monque/core mongodb@7
```

Core requires Node.js 22.24 or later and MongoDB 6.0 or later.
Install `mongodb` in the `^6.22.0` or `^7.8.0` range.
Change Streams and transactions require a replica set or sharded cluster.
Workers can poll a standalone MongoDB server.

## Run a worker

```typescript
import { defineJob, Monque } from "@monque/core";
import { MongoClient } from "mongodb";

const client = await MongoClient.connect("mongodb://localhost:27017");
const monque = new Monque(client.db("myapp"));

const logMessage = defineJob<{ message: string }>("log-message");

monque.register(
  logMessage,
  async (job) => {
    console.log(job.data.message);
  },
  { concurrency: 2, maxAttempts: 3 },
);
await monque.start();

await monque.enqueue(logMessage, { message: "Hello from Monque" });
await monque.schedule(
  logMessage,
  { message: "Daily reminder" },
  {
    cron: "0 9 * * *",
    timezone: "UTC",
    uniqueKey: "daily-reminder",
  },
);

async function shutdown() {
  await monque.dispose();
  await client.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
```

`defineJob()` gives the job a payload type that TypeScript checks wherever you use the definition. A plain
job name works in the same places. Register a worker for each job name you submit. `stop()` waits for running handlers up to
`shutdownTimeout` and lets you call `start()` again. Use `dispose()` for final shutdown,
including instances that only enqueue jobs. It closes admission immediately and releases
Monque-owned resources. Repeated calls share one Promise; a disposed instance cannot
initialize, restart, or perform database operations.

After `shutdownTimeout`, disposal aborts the `signal` of every handler that still runs:

```typescript
monque.register<{ url: string }>("import-feed", async (job, { signal }) => {
  const response = await fetch(job.data.url, { signal });
  await saveFeed(await response.json());
});
```

It then waits for these handlers and for started writes, so a handler that ignores its signal
delays disposal. Monque borrows your database connection; close your MongoDB client after
disposal finishes.

## Scheduling and execution

| Need                              | Use                                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Immediate or delayed work         | `enqueue(name, data, { runAt?, uniqueKey?, priority? })`                                                                           |
| Recurring work                    | `schedule(name, data, { cron, uniqueKey, timezone?, priority? })`                                                                  |
| Batch submission                  | `enqueueMany(jobs)` with per-job priority, scheduling, and unique keys                                                             |
| Jobs committed with business data | Pass `{ session }` to `enqueue()`, `enqueueMany()`, or `schedule()` inside your MongoDB transaction. Call `initialize()` before it |
| Payload validation                | Pass a Standard Schema compatible `schema` to `defineJob()`                                                                        |
| Retry policy                      | Set `maxAttempts`, `baseRetryInterval`, and `maxBackoffDelay` globally or per worker                                               |
| Concurrency limits                | Set `defaultWorkerConcurrency`, `instanceConcurrency`, or a worker's `concurrency`                                                 |
| Local processing control          | `pause(name?)`, `resume(name?)`, and `getProcessingState(name?)`                                                                   |

A unique key prevents duplicate pending or processing jobs with the same name. Once a
job is terminal, that key can be used again. Batch submission returns inserted and
deduplicated counts; without a transaction, a database error can leave partial writes.

Schema validation runs when a worker claims a job. Invalid input fails without invoking
the handler; transformed output is passed to the handler while stored input stays unchanged.

Retries and recovery can repeat a job. Handlers must tolerate repeated external side effects.
A pause prevents new local executions; running handlers and other scheduler instances continue.

### Job priority

Set `priority` with `enqueue()` or `schedule()`, or on each `enqueueMany()` item.
Values must be signed JavaScript safe integers. The default is `0`; negative values put
work below the default priority.

Within a Job Name, Monque claims due pending Jobs by priority from highest to lowest.
Ties use scheduled time, then identifier, both in ascending order. Future Jobs wait until
their scheduled time. Job Names still share processing capacity fairly. Priority does
not interrupt running handlers or guarantee start or completion order across instances.
A steady supply of higher-priority work can leave lower-priority Jobs waiting indefinitely.

```typescript
await monque.enqueue("send-email", { kind: "digest" }, { priority: -10 });
await monque.enqueue("send-email", { kind: "password-reset" }, { priority: 10 });
```

`enqueue()` and `enqueueMany()` do not change a Job that already has the unique key. `schedule()`
changes the recurring Job of the key, but its priority only if you pass one. A Job keeps its priority
when it is retried, rescheduled, recovered or repeated. Public reads and lifecycle events include its numeric value. Use
`setJobPriority(id, priority)` to change a pending Job's priority without changing its
scheduled time.

Jobs created before 1.18 can have no stored priority. They run after every other due Job, so
[start 1.22 once](https://ueberBrot.github.io/monque/core-concepts/scheduling/#jobs-without-a-priority)
before you upgrade. Upgrade all producers and claiming schedulers for consistent ordering.
If you manage indexes yourself, keep both the priority claim index and the deadline index. See
[priority and index deployment guidance](https://ueberBrot.github.io/monque/advanced/production-checklist/#9-ensure-index-permissions).

## Recovering interrupted work

A scheduler holds a lease on each job it runs and renews it while the handler works. After a
crash, another scheduler runs the job once the lease expires, by default after 5 minutes. Set
`leaseDuration` to change that time. See
[leases and recovery](https://ueberBrot.github.io/monque/advanced/heartbeat/) for tuning, and
[the upgrade guide](https://ueberBrot.github.io/monque/getting-started/upgrade-to-2/) if you come
from 1.x.

## Queries, actions, and events

Use `getJob()`, `listJobs()`, `getQueueStats()`, and `getQueueViewSummaries()`
to inspect jobs and local worker activity. Job actions include retry, cancellation,
rescheduling, and deletion, with bulk methods for matching jobs.

```typescript
monque.on("job:complete", ({ job, duration }) => {
  console.log(`${job.name} completed in ${duration}ms`);
});
monque.on("job:fail", ({ job, error, willRetry }) => {
  console.error(job.name, error.message, { willRetry });
});
```

For HTTP access, use [@monque/management](../management). Express applications can add
[@monque/management-express](../management-express) and
[@monque/dashboard-express](../dashboard-express).

## Effect applications

Use `MonqueScheduler` from [@monque/effect](../effect) with Effect 4.2.1 or a later 4.2.x release.
Pass a setup callback to `MonqueScheduler.layer(db, options, setup)` to register workers
and start processing. Omit the callback if you only enqueue jobs.
The scope disposes the scheduler when it closes. Close your MongoDB client afterward.

See the [Effect guide](https://ueberBrot.github.io/monque/integrations/effect/)
for services, error handling and shutdown. The [Effect host example](../../examples/effect-host/README.md)
includes workers, authentication for Management and the Dashboard, and optional tracing.

## Documentation

- [Jobs, batches, and transactions](https://ueberBrot.github.io/monque/core-concepts/jobs/)
- [Workers, validation, and pauses](https://ueberBrot.github.io/monque/core-concepts/workers/)
- [Retries](https://ueberBrot.github.io/monque/core-concepts/retry/)
- [Queries and actions](https://ueberBrot.github.io/monque/core-concepts/management/)
- [API reference](https://ueberBrot.github.io/monque/api/readme/)

## Development

From this package directory, run `vp run test:unit` for unit tests or `vp run test`
for the full suite. Integration tests use MongoDB Testcontainers and require Docker.
See the [repository README](../../README.md#development) for workspace commands.

## License

[ISC](./LICENSE)
