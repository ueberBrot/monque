/* oxlint-disable eslint/max-classes-per-file -- Each scenario needs fresh decorated constructors to isolate global TsED metadata. */
import type { PersistedJob } from "@monque/core";
import { PlatformTest } from "@tsed/platform-http/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { Cron, JobController } from "@/decorators";
import { MonqueService } from "@/services";

import { waitFor } from "../test-utils.js";
import { bootstrapMonque, resetMonque } from "./helpers/bootstrap.js";

@JobController("cron-test")
class CronTestJobs {
  public static handledIds: string[] = [];

  @Cron("* * * * *", { name: "minutely-job" })
  // oxlint-disable-next-line eslint/class-methods-use-this -- Decorated TsED handlers must remain prototype methods for discovery.
  runEveryMinute(job: PersistedJob) {
    CronTestJobs.handledIds.push(job._id.toString());
  }
}

@JobController("timezone-test")
class TimezoneTestJobs {
  @Cron("0 9 * * *", { timezone: "Asia/Kathmandu", uniqueKey: "daily-report", priority: 17 })
  // oxlint-disable-next-line eslint/class-methods-use-this -- Decorated TsED handlers must remain prototype methods for discovery.
  dailyReport(): void {}
}

describe("Timezone scheduling through Ts.ED", () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-01-15T00:00:00Z"));
    await bootstrapMonque({ imports: [TimezoneTestJobs], connectionStrategy: "dbFactory" });
  });

  afterEach(async () => {
    try {
      await resetMonque();
    } finally {
      vi.useRealTimers();
    }
  });

  it("forwards decorator timezone and deduplication options during registration", async () => {
    const service = PlatformTest.get<MonqueService>(MonqueService);

    const { jobs } = await service.getJobsWithCursor({
      filter: { name: "timezone-test.dailyReport" },
    });

    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      timezone: "Asia/Kathmandu",
      priority: 17,
      uniqueKey: "daily-report",
      nextRunAt: new Date("2026-01-15T03:15:00Z"),
    });
  });

  it("forwards service schedule timezone options and returns saved metadata", async () => {
    const service = PlatformTest.get<MonqueService>(MonqueService);

    const job = await service.schedule(
      "0 9 * * *",
      "service-report",
      {},
      { timezone: "Europe/Berlin", priority: -9 },
    );

    await expect(service.getJob(job._id)).resolves.toMatchObject({
      timezone: "Europe/Berlin",
      priority: -9,
      nextRunAt: new Date("2026-01-15T08:00:00Z"),
    });
  });
});

describe("Cron Job Integration", () => {
  afterEach(resetMonque);

  describe("Cron Scheduling", () => {
    beforeEach(async () => {
      CronTestJobs.handledIds = [];
      await bootstrapMonque({
        imports: [CronTestJobs],
        connectionStrategy: "dbFactory",
      });
    });

    it("should schedule cron job on startup", async () => {
      const monqueService = PlatformTest.get<MonqueService>(MonqueService);
      expect(monqueService).toBeDefined();

      // Verify job exists in DB
      const { jobs } = await monqueService.getJobsWithCursor({
        filter: { name: "cron-test.minutely-job" },
      });

      // Monque.schedule ensures a single job for the schedule signature
      expect(jobs.length).toBeGreaterThan(0);
      const scheduleJob = jobs.find((j: PersistedJob) => j.repeatInterval === "* * * * *");
      expect(scheduleJob).toBeDefined();
    });

    it("should execute cron job handler when triggered", async () => {
      const monqueService = PlatformTest.get<MonqueService>(MonqueService);

      // Another run of the same handler must not count as execution of this job.
      await monqueService.now("cron-test.minutely-job", {});
      const job = await monqueService.now("cron-test.minutely-job", {});
      const id = job._id.toString();

      // Wait for processing
      await waitFor(() => CronTestJobs.handledIds.includes(id));

      expect(CronTestJobs.handledIds.filter((handledId) => handledId === id)).toHaveLength(1);
    });
  });
});
