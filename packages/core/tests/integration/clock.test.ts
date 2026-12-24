import type { Db } from "mongodb";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import { JobStatus, Monque } from "@/index";
import {
  cleanupTestDb,
  getTestDb,
  listJobs,
  stopMonqueInstances,
  uniqueCollectionName,
  waitFor,
} from "@test-utils/test-utils";
import { JobFactoryHelpers } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";

import { requireValue } from "./helpers";

const START = Date.UTC(2030, 0, 1);
const HOUR = 3_600_000;

describe("clock and random settings", () => {
  let db: Db;
  const instances: Monque[] = [];
  beforeAll(async () => {
    db = await getTestDb("clock-settings");
  });
  afterEach(async () => {
    await stopMonqueInstances(instances);
  });
  afterAll(async () => {
    await cleanupTestDb(db);
  });

  it("runs a delayed job when the clock reaches its date", async () => {
    const { clock, advance } = createManualClock(START);

    const monque = new Monque(db, { collectionName: uniqueCollectionName("clock"), clock });
    instances.push(monque);
    await monque.initialize();
    const runs: number[] = [];
    monque.register("work", () => {
      runs.push(clock.now());
    });
    const job = await monque.enqueue("work", {}, { runAt: new Date(START + HOUR) });
    monque.start();

    advance(HOUR - 1000);
    await monque.now("work", {});
    await waitFor(() => {
      advance(10);

      return runs.length === 1;
    });
    await expect(monque.getJob(job._id)).resolves.toMatchObject({ status: JobStatus.PENDING });

    await waitFor(() => {
      advance(100);

      return runs.length === 2;
    });
    expect(runs[1]).toBeGreaterThanOrEqual(START + HOUR);
  });

  it("retries a single job at once, and spreads a bulk retry over 30 seconds", async () => {
    const { clock, advance } = createManualClock(START);
    const collectionName = uniqueCollectionName("bulk-retry");
    const monque = new Monque(db, { collectionName, clock });
    instances.push(monque);
    await monque.initialize();
    const past = new Date(START - HOUR);

    const priorities = Array.from({ length: 50 }, (_, index) => index - 7);

    const failed = priorities.map((priority) =>
      JobFactoryHelpers.failed({
        priority,
        name: "retry",
        claimId: "old-claim",
        claimedBy: "old-owner",
        lockedAt: past,
        lastHeartbeat: past,
        leaseExpiresAt: past,
      }),
    );

    await db.collection(collectionName).insertMany(failed);
    const first = requireValue(failed[0]);
    await expect(monque.retryJob(first._id.toHexString())).resolves.toMatchObject({
      priority: -7,
      failCount: 0,
      nextRunAt: new Date(START),
    });
    advance(60_000);
    await expect(
      monque.retryJobs({ name: "retry", status: JobStatus.FAILED }),
    ).resolves.toStrictEqual({ count: 49, errors: [] });

    const jobs = await listJobs(monque, { name: "retry", status: JobStatus.PENDING });
    expect(jobs.map(({ priority }) => priority)).toStrictEqual(priorities);
    expect(
      jobs.flatMap((job) =>
        Object.keys(job).filter((key) => /claim|lock|lease|heartbeat|reason/iu.test(key)),
      ),
    ).toStrictEqual([]);
    const delays = jobs.slice(1).map((job) => job.nextRunAt.getTime() - clock.now());
    const [shortest, longest] = [Math.min(...delays), Math.max(...delays)];

    // The chance that 49 random delays lie within 15 seconds is below one in a billion.
    expect({
      inRange: shortest >= 0 && longest < 30_000,
      spread: longest - shortest > 15_000,
    }).toStrictEqual({ inRange: true, spread: true });
  });

  it("uses the clock for cron dates, and both settings for retry dates", async () => {
    const { clock, advance } = createManualClock(START);

    const monque = new Monque(db, {
      clock,
      collectionName: uniqueCollectionName("retry"),
      random: () => 0,
      baseRetryInterval: 1000,
    });

    instances.push(monque);
    await monque.initialize();
    const failed = Promise.withResolvers<Date>();
    monque.once("job:fail", ({ job }) => {
      failed.resolve(job.nextRunAt);
    });
    monque.register("work", () => {
      throw new Error("Failed");
    });

    const daily = await monque.schedule("0 0 * * *", "report", {}, { timezone: "UTC" });
    expect(daily).toMatchObject({
      createdAt: new Date(START),
      nextRunAt: new Date(START + 24 * HOUR),
    });

    await monque.enqueue("work", {});
    monque.start();
    let failedAt = 0;
    monque.once("job:start", () => {
      failedAt = clock.now();
    });
    await waitFor(() => {
      advance(1);

      return failedAt > 0;
    });
    // The first retry waits 2 seconds. A random value of 0 takes off the full 25% jitter.
    await expect(failed.promise).resolves.toStrictEqual(new Date(failedAt + 1500));
  });
});
