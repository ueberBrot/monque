# @monque/tsed

This package adds a [Monque](../core) scheduler to a Ts.ED application. Decorators register the workers, and
you inject `MonqueService` to add and read jobs. The scheduler starts and stops with the application.

## Installation

```bash
bun add @monque/tsed @monque/core mongodb@7
```

Install the same version of every Monque package. Use `@tsed/core` and `@tsed/di` in the `^8.41.2` range
and `mongodb` in the `^6.22.0` or `^7.8.0` range. If you use Mongoose, install `@tsed/mongoose` in the
`^8.41.2` range too, and a `mongodb` version with the same major version as the driver of Mongoose.

## Configuration

Import `MonqueModule` and tell it which database to use:

```typescript
import { MonqueModule } from "@monque/tsed";
import { Configuration } from "@tsed/di";
import { MongoClient } from "mongodb";

const client = new MongoClient("mongodb://localhost:27017");

@Configuration({
  imports: [MonqueModule],
  monque: {
    dbFactory: async () => {
      await client.connect();
      return client.db("my-app");
    },
  },
})
export class Server {}
```

To use the connection of `@tsed/mongoose`, set `dbToken: MongooseService`. Monque does not close the
connection.

The `monque` configuration also accepts the
[scheduler options](https://ueberBrot.github.io/monque/core-concepts/options/). If an application must only add
jobs, set `disableJobProcessing: true`. It then runs no workers.

## Usage

```typescript
import { defineJob } from "@monque/core";
import type { JobOf } from "@monque/core";
import { Cron, Job, JobController, MonqueService } from "@monque/tsed";
import { inject, Service } from "@tsed/di";

const sendEmail = defineJob<{ to: string }>("email.send");

@JobController("email")
export class EmailJobs {
  @Job(sendEmail)
  async send(job: JobOf<typeof sendEmail>) {
    console.log(`Sending an email to ${job.data.to}`);
  }

  @Cron("0 9 * * *", { name: "digest", timezone: "UTC" })
  async sendDigest() {
    console.log("Sending the daily digest");
  }
}

@Service()
export class AccountService {
  private readonly monque = inject(MonqueService);

  async signUp(email: string) {
    await this.monque.enqueue(sendEmail, { to: email });
  }
}
```

Import the file of the controller in your application. Ts.ED finds only controllers that are imported.

`@Job()` also accepts a name. The controller adds its own name in front, so `@Job("send")` is the job
`email.send`. `@Cron()` adds its job when the application starts.

See the [Ts.ED guide](https://ueberBrot.github.io/monque/integrations/tsed/) for Mongoose, start and stop, and
options, and the [API reference](https://ueberBrot.github.io/monque/api-tsed/readme/).

## Development

`vp run test` in this directory runs all tests. The integration tests start MongoDB in Docker. See the
[repository README](../../README.md#development) for the other commands.

## License

[ISC](./LICENSE)
