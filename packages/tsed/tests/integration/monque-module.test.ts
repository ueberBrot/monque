import { setTimeout } from "node:timers/promises";
import {
  defineJob,
  InvalidCronError,
  JobStatus,
  MonqueError,
  NonRetryableError,
} from "@monque/core";
import type { Job, JobHandlerContext, JobOf } from "@monque/core";
import {
  context,
  DIContext,
  Inject,
  injector,
  LOGGER,
  ProviderScope,
  runInContext,
  Scope,
} from "@tsed/di";
import { MongooseService } from "@tsed/mongoose";
import { PlatformTest } from "@tsed/platform-http/testing";
import { MongoClient } from "mongodb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { z } from "zod";

import { Cron, JobController, Job as MonqueJob } from "@/decorators";
import { MonqueService } from "@/services";

import { bootstrapMonque, resetMonque } from "./helpers/bootstrap.js";
import { getMongoUrl } from "./helpers/mongo-container.js";

const handled: { method: string; data: unknown; controller: object }[] = [];

const importUsers = defineJob("users.import", { schema: z.string().transform(Number) });

const count = defineJob("count", { schema: z.string().transform(Number) });

const yearlyReport = defineJob("mail.report");

const archive = Symbol("archive");

/** The hook that Ts.ED calls when it destroys a provider. */
const onDestroy = "$onDestroy";

const createdFor: string[] = [];

const destroyed: object[] = [];

@JobController("mail")
class MailJobs {
  @MonqueJob("send")
  send(job: Job, { signal }: JobHandlerContext) {
    handled.push({ method: "send", data: [job.data, signal.aborted], controller: this });
  }

  @MonqueJob(importUsers)
  importUsers(job: JobOf<typeof importUsers>) {
    handled.push({ method: "importUsers", data: job.data, controller: this });
  }

  @MonqueJob("archive")
  [archive](job: Job) {
    handled.push({ method: "archive", data: job.data, controller: this });
  }

  @Cron("0 0 1 1 *", { name: yearlyReport })
  report(job: Job) {
    handled.push({ method: "report", data: job.data, controller: this });
  }
}

@JobController()
class PlainJobs {
  @MonqueJob("cleanup")
  cleanup(job: Job) {
    handled.push({ method: "cleanup", data: job.data, controller: this });
  }

  @MonqueJob(count)
  count(job: Job<number>) {
    handled.push({ method: "count", data: job.data, controller: this });
  }
}

@JobController("request-scoped")
@Scope(ProviderScope.REQUEST)
class RequestScopedJobs {
  constructor(@Inject(DIContext) { id }: DIContext) {
    createdFor.push(id);
  }

  @MonqueJob("job")
  handle(job: Job) {
    handled.push({ method: "handle", data: job.data, controller: this });
  }

  [onDestroy]() {
    destroyed.push(this);
  }
}

@JobController("cleanup-failure")
@Scope(ProviderScope.REQUEST)
class CleanupFailureJobs {
  @MonqueJob("completes")
  completes() {}

  @MonqueJob("fails")
  fails() {
    throw new NonRetryableError("Account no longer exists");
  }

  [onDestroy]() {
    throw new Error("Connection already closed");
  }
}

@JobController("account")
class AccountJobs {
  @MonqueJob("sync")
  sync() {
    throw new NonRetryableError("Account no longer exists");
  }
}

@JobController("reports")
class DailyReport {
  @Cron("0 9 * * *", {
    timezone: "Asia/Kathmandu",
    priority: 17,
    concurrency: 3,
  })
  daily(): void {}

  @Cron("0 0 1 * *", { uniqueKey: "bills" })
  monthly(): void {}
}

const getService = () => PlatformTest.get<MonqueService>(MonqueService);

describe("MonqueModule", () => {
  beforeEach(() => {
    handled.length = 0;
    createdFor.length = 0;
    destroyed.length = 0;
  });

  afterEach(resetMonque);

  it("runs the decorated method of each job with its validated payload and its signal", async () => {
    await bootstrapMonque({ connectionStrategy: "mongoose", imports: [MailJobs, PlainJobs] });
    const service = getService();

    await service.enqueue("mail.send", 1);
    await service.enqueue("mail.report", 2);
    await service.enqueue("cleanup", 3);
    await service.enqueue(importUsers, "4");
    await service.enqueue("mail.archive", 5);
    await service.enqueue("count", "6");
    await vi.waitUntil(() => handled.length === 6, 5000);

    const mailJobs: unknown = expect.any(MailJobs);
    const plainJobs: unknown = expect.any(PlainJobs);
    expect(handled).toStrictEqual(
      expect.arrayContaining([
        { method: "send", data: [1, false], controller: mailJobs },
        { method: "report", data: 2, controller: mailJobs },
        { method: "cleanup", data: 3, controller: plainJobs },
        { method: "importUsers", data: 4, controller: mailJobs },
        { method: "archive", data: 5, controller: mailJobs },
        { method: "count", data: 6, controller: plainJobs },
      ]),
    );
  });

  it("creates a request-scoped controller for each job and destroys it afterwards", async () => {
    await bootstrapMonque({ connectionStrategy: "db", imports: [RequestScopedJobs] });

    const first = await getService().enqueue("request-scoped.job", 1);
    const second = await getService().enqueue("request-scoped.job", 2);
    await vi.waitUntil(() => destroyed.length === 2, 5000);

    expect(createdFor.toSorted()).toStrictEqual([first._id.toString(), second._id.toString()]);
    expect(new Set(destroyed).size).toBe(2);
    expect(new Set(destroyed)).toStrictEqual(new Set(handled.map(({ controller }) => controller)));
  });

  it("runs a job in its own context when a request adds it", async () => {
    const contexts: DIContext[] = [];

    @JobController("context")
    class EphemeralContextJobs {
      @MonqueJob("read")
      read() {
        contexts.push(context());
      }
    }

    await bootstrapMonque({ connectionStrategy: "db", imports: [EphemeralContextJobs] });
    const request = new DIContext({ id: "request", injector: injector() });

    const { _id: jobId } = await runInContext(
      request,
      async () => await getService().enqueue("context.read", {}),
    );

    await vi.waitUntil(() => contexts.length === 1, 5000);

    expect(contexts.map(({ id }) => id)).toStrictEqual([jobId.toString()]);
  });

  it("keeps the result of a job when the cleanup of its context fails", async () => {
    await bootstrapMonque({ connectionStrategy: "db", imports: [CleanupFailureJobs] });
    const service = getService();
    const logError = vi.spyOn(PlatformTest.get<LOGGER>(LOGGER), "error");
    const results: object[] = [];

    service.monque.on("job:complete", ({ job: { name } }) => {
      results.push({ name });
    });

    service.monque.on("job:fail", ({ job: { name }, error, willRetry }) => {
      results.push({ name, error, willRetry });
    });

    const { _id: jobId } = await service.enqueue("cleanup-failure.completes", {});
    await service.enqueue("cleanup-failure.fails", {});
    await vi.waitUntil(() => results.length === 2, 5000);

    expect(results).toStrictEqual(
      expect.arrayContaining([
        { name: "cleanup-failure.completes" },
        {
          name: "cleanup-failure.fails",
          error: new NonRetryableError("Account no longer exists"),
          willRetry: false,
        },
      ]),
    );
    expect(logError).toHaveBeenCalledWith({
      jobId,
      event: "MONQUE_JOB_CLEANUP_ERROR",
      jobName: "cleanup-failure.completes",
      message: "Error cleaning up after job cleanup-failure.completes",
      error: new Error("Connection already closed"),
    });
  });

  it("logs the error of a job and keeps that it is not retryable", async () => {
    await bootstrapMonque({
      connectionStrategy: "db",
      imports: [AccountJobs],
      monqueConfig: { maxAttempts: 10 },
    });
    const logError = vi.spyOn(PlatformTest.get<LOGGER>(LOGGER), "error");
    const { _id: jobId } = await getService().enqueue("account.sync", {});

    await vi.waitUntil(async () => {
      const job = await getService().getJob(jobId);

      return job?.status === JobStatus.FAILED;
    }, 5000);

    await expect(getService().getJob(jobId)).resolves.toMatchObject({
      failCount: 1,
      failReason: "Account no longer exists",
    });
    expect(logError.mock.calls).toStrictEqual([
      [
        {
          jobId,
          event: "MONQUE_JOB_ERROR",
          jobName: "account.sync",
          message: "Error processing job account.sync",
          error: new NonRetryableError("Account no longer exists"),
        },
      ],
    ]);
  });

  it("schedules a cron method with its options", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-15T00:00:00Z") });

    try {
      await bootstrapMonque({ connectionStrategy: "dbFactory", imports: [DailyReport] });

      await expect(getService().listJobs()).resolves.toMatchObject({
        jobs: [
          { name: yearlyReport.name, uniqueKey: `cron:${yearlyReport.name}` },
          {
            name: "reports.daily",
            repeatInterval: "0 9 * * *",
            timezone: "Asia/Kathmandu",
            priority: 17,
            uniqueKey: "cron:reports.daily",
            nextRunAt: new Date("2026-01-15T03:15:00Z"),
          },
          { name: "reports.monthly", repeatInterval: "0 0 1 * *", uniqueKey: "bills" },
        ],
      });
      await expect(
        getService().getQueueViewSummaries({ name: "reports.daily" }),
      ).resolves.toMatchObject([{ worker: { concurrency: 3 } }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("prefers the options of a decorator to the module options", async () => {
    @JobController("retry")
    class EphemeralRetryJobs {
      @MonqueJob("custom", { maxAttempts: 2, baseRetryInterval: 0 })
      custom() {
        throw new Error("Unavailable");
      }

      @MonqueJob("default")
      inherited() {
        throw new Error("Unavailable");
      }
    }

    await bootstrapMonque({ imports: [EphemeralRetryJobs], monqueConfig: { maxAttempts: 1 } });
    const service = getService();
    await service.enqueue("retry.custom", {});
    await service.enqueue("retry.default", {});
    const filter = { status: JobStatus.FAILED };

    await vi.waitUntil(async () => {
      const { jobs } = await service.listJobs({ filter });

      return jobs.length === 2;
    }, 5000);

    const { jobs } = await service.listJobs({ filter });
    const failCounts = new Map(jobs.map(({ name, failCount }) => [name, failCount]));
    expect(failCounts).toStrictEqual(
      new Map([
        ["retry.custom", 2],
        ["retry.default", 1],
      ]),
    );
  });

  it("waits for a running job when the application stops", async () => {
    const started = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const actions: string[] = [];

    @JobController("shutdown")
    class EphemeralShutdownJobs {
      @MonqueJob("slow")
      async slow() {
        started.resolve(undefined);
        await release.promise;
        actions.push("job finished");
      }
    }

    await bootstrapMonque({ imports: [EphemeralShutdownJobs] });
    await getService().enqueue("shutdown.slow", {});
    await started.promise;

    const stop = async () => {
      await PlatformTest.reset();
      actions.push("application stopped");
    };

    const stopping = stop();
    await setTimeout(50);
    release.resolve(undefined);
    await stopping;

    expect(actions).toStrictEqual(["job finished", "application stopped"]);
  });

  it("stores the result of a running job if the scheduler stops before the application", async () => {
    const started = Promise.withResolvers<undefined>();

    @JobController("shutdown")
    class EphemeralMongooseShutdownJobs {
      @MonqueJob("slow")
      async slow() {
        started.resolve(undefined);
        await setTimeout(50);
      }
    }

    await bootstrapMonque({
      connectionStrategy: "mongoose",
      imports: [EphemeralMongooseShutdownJobs],
    });
    const { name: dbName } = PlatformTest.get<MongooseService>(MongooseService).get() ?? {};
    await getService().enqueue("shutdown.slow", {});
    await started.promise;

    await getService().monque.stop();
    await PlatformTest.reset();

    const client = await MongoClient.connect(getMongoUrl(), { directConnection: true });
    const db = client.db(dbName);

    try {
      await expect(
        db.collection("monque_jobs").findOne({ name: "shutdown.slow" }),
      ).resolves.toMatchObject({ status: JobStatus.COMPLETED });
    } finally {
      await db.dropDatabase();
      await client.close();
    }
  });

  it("does not start with two jobs of the same name", async () => {
    @JobController("mail")
    class EphemeralFirstJobs {
      @MonqueJob("send")
      send() {}
    }

    @JobController("mail")
    class EphemeralSecondJobs {
      @MonqueJob("send")
      send() {}
    }

    await expect(
      bootstrapMonque({ imports: [EphemeralFirstJobs, EphemeralSecondJobs] }),
    ).rejects.toThrow(
      'Duplicate job registration detected. Job "mail.send" is already registered.',
    );
  });

  it("does not start with an invalid cron pattern", async () => {
    @JobController("reports")
    class EphemeralBlankCronJobs {
      @Cron("", { name: "blank" })
      blank() {}
    }

    await expect(bootstrapMonque({ imports: [EphemeralBlankCronJobs] })).rejects.toThrow(
      InvalidCronError,
    );
  });

  it("does not start with invalid scheduler options", async () => {
    await expect(
      bootstrapMonque({ monqueConfig: { defaultWorkerConcurrency: Number.NaN } }),
    ).rejects.toThrow(MonqueError);
  });

  it("starts nothing when it is disabled", async () => {
    await bootstrapMonque({ connectionStrategy: "dbFactory", monqueConfig: { enabled: false } });

    await expect(getService().enqueue("test", {})).rejects.toThrow(
      "MonqueService is not initialized",
    );
  });

  it("registers no worker when job processing is disabled", async () => {
    await bootstrapMonque({
      connectionStrategy: "db",
      imports: [MailJobs],
      monqueConfig: { disableJobProcessing: true },
    });

    await getService().enqueue("mail.send", {});

    expect(getService().isRunning()).toBe(false);
    await expect(getService().getQueueViewSummaries({ name: "mail.send" })).resolves.toMatchObject([
      { name: "mail.send", stats: { pending: 1 }, worker: null },
    ]);
  });
});
