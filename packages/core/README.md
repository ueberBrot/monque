# @monque/core

This package runs background jobs in Node.js and stores them in MongoDB. You register workers and add jobs. Several
processes can share the jobs of one collection.

## Installation

```bash
bun add @monque/core mongodb@7
```

You need Node.js 22.24 or later, MongoDB 6.0 or later, and the `mongodb` package in the range `^6.22.0` or
`^7.8.0`. Change Streams and transactions need a replica set or a sharded cluster. On a standalone server,
Monque polls for new jobs.

## Usage

```typescript
import { defineJob, Monque } from "@monque/core";
import { MongoClient } from "mongodb";

const client = await MongoClient.connect("mongodb://localhost:27017");
const monque = new Monque(client.db("myapp"));

const sendEmail = defineJob<{ to: string }>("send-email");

monque.register(
  sendEmail,
  async (job) => {
    console.log(`Sending an email to ${job.data.to}`);
  },
  { concurrency: 2, maxAttempts: 3 },
);
await monque.start();

// Now
await monque.enqueue(sendEmail, { to: "ada@example.com" });

// In one hour
await monque.enqueue(
  sendEmail,
  { to: "ada@example.com" },
  { runAt: new Date(Date.now() + 3_600_000) },
);

// Every day at 9:00
await monque.schedule(
  sendEmail,
  { to: "ada@example.com" },
  { cron: "0 9 * * *", timezone: "UTC", uniqueKey: "daily-email" },
);

async function shutdown() {
  await monque.dispose();
  await client.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
```

`defineJob()` gives the job a payload type, which TypeScript checks wherever you use the definition.

A failed job is retried, and after a crash another process runs the job again. Write workers that are
[safe to repeat](https://ueberBrot.github.io/monque/core-concepts/jobs/#write-handlers-that-are-safe-to-repeat).

Monque does not close your MongoDB client. Close it after `dispose()`.

## Documentation

- [Jobs](https://ueberBrot.github.io/monque/core-concepts/jobs/): unique keys, priorities, batches and
  transactions
- [Workers](https://ueberBrot.github.io/monque/core-concepts/workers/): payload checks, concurrency, shutdown
  and events
- [Recurring jobs](https://ueberBrot.github.io/monque/core-concepts/scheduling/)
- [Retries](https://ueberBrot.github.io/monque/core-concepts/retry/)
- [Read and change jobs](https://ueberBrot.github.io/monque/core-concepts/management/)
- [Scheduler options](https://ueberBrot.github.io/monque/core-concepts/options/)
- [Production checklist](https://ueberBrot.github.io/monque/advanced/production-checklist/)
- [Upgrade to 2.0](https://ueberBrot.github.io/monque/getting-started/upgrade-to-2/)
- [API reference](https://ueberBrot.github.io/monque/api/readme/)

To see jobs in the browser, add the [Dashboard](https://ueberBrot.github.io/monque/dashboard/setup/). In Effect
applications, use [@monque/effect](../effect).

## Development

`vp run test:unit` in this directory runs the unit tests. `vp run test` also runs the integration tests, which
start MongoDB in Docker. See the [repository README](../../README.md#development) for the other commands.

## License

[ISC](./LICENSE)
