# @monque/tsed

This package adds a Monque scheduler to a Ts.ED application. Decorators register the workers, and you
inject `MonqueService` to add and read jobs. The scheduler starts and stops with the application.

## Installation

```bash
bun add @monque/tsed @monque/core mongodb@7
```

Install the same version of every Monque package. Use `@tsed/core` and `@tsed/di` in the `^8.41.2` range
and `mongodb` in the `^6.22.0` or `^7.8.0` range. If you use Mongoose, install `@tsed/mongoose` in the
`^8.41.2` range too, and a `mongodb` version with the same major version as the driver of Mongoose.

## Configure the database

Import `MonqueModule` and set one of `db`, `dbFactory` or `dbToken` in the `monque` configuration. With
`@tsed/mongoose`, use `MongooseService` as `dbToken`:

```typescript
import { MonqueModule } from "@monque/tsed";
import { Configuration } from "@tsed/di";
import { MongooseService } from "@tsed/mongoose";

@Configuration({
  imports: [MonqueModule],
  mongoose: [{ id: "default", url: "mongodb://localhost:27017/myapp" }],
  monque: {
    dbToken: MongooseService,
    mongooseConnectionId: "default",
    defaultWorkerConcurrency: 5,
  },
})
export class Server {}
```

With the MongoDB driver, use a connected `Db`:

- `db` takes the `Db` itself.
- `dbFactory` takes a function that returns it. The function can be async.
- `dbToken` takes the token of a provider that returns it.

Monque does not close the connection. Close it after the application stopped the scheduler.

The `monque` configuration also accepts the
[scheduler options](https://ueberBrot.github.io/monque/api/interfaces/monqueoptions/), for example
`pollInterval` and `leaseDuration`.

## Register workers

```typescript
import type { Job as MonqueJob, JobHandlerContext } from "@monque/core";
import { Cron, Job, JobController } from "@monque/tsed";

@JobController("logs")
export class LogJobs {
  @Job("message", { concurrency: 2, maxAttempts: 3 })
  async writeMessage(job: MonqueJob<{ message: string }>, { signal }: JobHandlerContext) {
    await fetch("https://logs.example.com", { method: "POST", body: job.data.message, signal });
  }

  @Cron("0 9 * * *", { name: "daily", timezone: "UTC", uniqueKey: "logs.daily" })
  async daily() {
    console.log("Daily reminder");
  }
}
```

Import the file in your application. Ts.ED finds only controllers that are imported.

The Job Names are `logs.message` and `logs.daily`. `signal` aborts when the application stops and the job
takes longer than `shutdownTimeout`.

Always set a `uniqueKey` for `@Cron`. Without it, every start of the application adds another recurring job.

`@Job()` accepts the worker options. `@Cron()` accepts the worker options, the schedule options and
`name`. Without `name`, the name of the method is used.

Each job runs in its own Ts.ED context, so a controller can have the scope `request`.

## Add and read jobs

Use the full Job Name, or a definition from `defineJob()` that you also pass to `@Job()`:

```typescript
import { MonqueService } from "@monque/tsed";
import { Inject, Service } from "@tsed/di";

@Service()
export class LogService {
  constructor(@Inject(MonqueService) private readonly monque: MonqueService) {}

  async log(message: string) {
    return await this.monque.enqueue("logs.message", { message });
  }
}
```

`MonqueService` has the methods of [Monque](../core/README.md) that add, read, change and pause jobs. To
write jobs in your own MongoDB transaction, pass its `session` in the options.

If an application must only add jobs, set `disableJobProcessing: true`. It then runs no workers.

You can also pass `MonqueService` as `monque` to the [Management API](../management).

## Documentation

- [Ts.ED guide](https://ueberBrot.github.io/monque/integrations/tsed/)
- [Ts.ED API reference](https://ueberBrot.github.io/monque/api-tsed/readme/)

## Development

`vp run test` in this directory runs all tests. The integration tests start MongoDB in Docker. See the
[repository README](../../README.md#development) for the other commands.

## License

[ISC](./LICENSE)
