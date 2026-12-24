# @monque/tsed

Register Monque workers with Ts.ED decorators and inject `MonqueService` to submit or
inspect jobs. `MonqueModule` starts and stops the scheduler with your application.
Each handler execution gets its own context for request-scoped dependencies.

## Installation

In an existing Ts.ED application:

```bash
bun add @monque/tsed @monque/core mongodb
```

Install the same version of every Monque package. Install `@tsed/core` and `@tsed/di`
in the `^8.41.2` range and `mongodb` in the `^6.22.0` or `^7.8.0` range.
If you use Mongoose, install `@tsed/mongoose` in the `^8.41.2` range too.

## Configure the database

Import `MonqueModule` and provide one of `db`, `dbFactory`, or `dbToken` in your
application's `monque` configuration. For an application using `@tsed/mongoose`:

```bash
bun add @tsed/mongoose mongoose
```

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
    workerConcurrency: 5,
  },
})
export class Server {}
```

Add this configuration to your existing Ts.ED server. `mongooseConnectionId` selects
which connection to use; `dbToken: MongooseService` provides that connection to Monque.

For the native driver, pass an already connected `Db` as `db`, return it from
`dbFactory`, or supply its DI provider through `dbToken`. Your application owns the
connection and must close it after the scheduler stops.

## Register workers

Ensure your application imports the job controller so Ts.ED can discover it:

```typescript
import type { Job as MonqueJob, JobHandlerContext } from "@monque/core";
import { Cron, Job, JobController } from "@monque/tsed";

@JobController("logs")
export class LogJobs {
  @Job("message", { concurrency: 2, maxRetries: 3 })
  async writeMessage(job: MonqueJob<{ message: string }>, { signal }: JobHandlerContext) {
    await fetch("https://logs.example.com", { method: "POST", body: job.data.message, signal });
  }

  @Cron("0 9 * * *", { name: "daily", timezone: "UTC" })
  async daily() {
    console.log("Daily reminder");
  }
}
```

The registered job names are `logs.message` and `logs.daily`. `signal` aborts when the
application shuts down and the job outlasts `shutdownTimeout`. `@Job()` accepts worker
concurrency, retry settings, and a Standard Schema compatible `schema`. `@Cron()`
accepts the same options, a job name, and schedule options such as `priority`, `timezone`, and `uniqueKey`.
Scheduler settings such as `pollInterval` and `leaseDuration` belong in `monque` configuration.

## Submit and inspect jobs

Inject `MonqueService` and use fully qualified job names:

```typescript
import { MonqueService } from "@monque/tsed";
import { Inject, Service } from "@tsed/di";

@Service()
export class LogService {
  constructor(@Inject(MonqueService) private readonly monque: MonqueService) {}

  async log(message: string) {
    return this.monque.enqueue("logs.message", { message });
  }
}
```

`MonqueService.now(name, data, { priority, session })` accepts immediate creation options.
`enqueue()` and `schedule()` accept `priority` in their options, and `enqueueMany()` accepts
it per Job. Priorities are signed safe integers (default `0`) and survive retries,
rescheduling, recovery, and recurring runs. Submitting an active unique key again keeps
the Job's original priority, payload, and schedule. Upgrade core on all producers and Scheduler Instances
for consistent priority ordering. Use `MonqueService.setJobPriority(id, priority)` to change
the priority of a pending Job.

`MonqueService` also exposes batch submission, recurring schedules, cursor queries,
queue statistics, job actions, and local pause/resume controls. Pass `{ session }` to
`enqueue()`, `now()`, `enqueueMany()`, or `schedule()` to join a transaction owned by your application.
The session must come from the same MongoDB client as the configured database.

Set `disableJobProcessing: true` in the `monque` configuration for a producer-only
application. It can submit and inspect jobs without registering or running workers.

For HTTP access, you can pass `MonqueService` as the Management API's `monque` option.
See [@monque/management](../management) for authorization and available operations.

## Documentation

- [Ts.ED setup and payload validation](https://ueberBrot.github.io/monque/integrations/tsed/)
- [Ts.ED API reference](https://ueberBrot.github.io/monque/api-tsed/readme/)
- [Core scheduling and execution](../core/README.md)

## Development

Run `vp run test` from this package directory. Integration tests use the repository's
MongoDB Testcontainers setup and require Docker. See the
[repository README](../../README.md#development) for workspace commands.

## License

[ISC](./LICENSE)
