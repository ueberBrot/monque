import { once } from "node:events";
import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { JobIntake } from "@/scheduler/services/job-intake.js";
import { uniqueCollectionName, useSchedulers } from "@test-utils/test-utils.js";
import { createMockContext } from "@tests/factories";
import { createManualClock } from "@tests/setup/clock.js";
import { getMongoClient } from "@tests/setup/mongodb.js";

describe("schedule", () => {
  const suite = useSchedulers("schedule");

  it("keeps the times, the timezone and the priority of a job that another scheduler runs", async () => {
    // New York changes to summer time on 8 March.
    const { clock, advance } = createManualClock(Date.UTC(2026, 2, 7));

    const options = {
      clock,
      collectionName: uniqueCollectionName("schedule"),
      baseRetryInterval: 1000,
      random: () => 0.75,
    };

    const { monque: producer } = await suite.create(options);
    const { monque: worker } = await suite.create(options);

    const { _id, nextRunAt } = await producer.schedule(
      "report",
      {},
      { cron: "0 9 * * *", uniqueKey: "report", timezone: "America/New_York" },
    );

    expect(nextRunAt).toStrictEqual(new Date("2026-03-07T14:00:00Z"));
    await producer.setJobPriority(_id.toHexString(), -4);
    const failed = once(worker, "job:fail");
    const completed = once(worker, "job:complete");
    worker.register("report", ({ failCount }) => {
      if (failCount === 0) {
        throw new Error("Failed once");
      }
    });
    advance(14 * 3_600_000);
    await worker.start();
    await failed;
    await expect(producer.getJob(_id)).resolves.toMatchObject({
      nextRunAt: new Date("2026-03-07T14:00:02.250Z"),
      priority: -4,
      failCount: 1,
    });
    advance(2250);
    await completed;
    await expect(producer.getJob(_id)).resolves.toMatchObject({
      nextRunAt: new Date("2026-03-08T13:00:00Z"),
      timezone: "America/New_York",
      priority: -4,
      failCount: 0,
      status: JobStatus.PENDING,
    });
  });

  it("stores null for a missing payload, also if the driver ignores undefined values", async () => {
    const collection = suite.db.collection(uniqueCollectionName("schedule"), {
      ignoreUndefined: true,
    });

    const intake = new JobIntake({ ...createMockContext(), collection });
    const options = { cron: " @daily ", uniqueKey: "key" };
    await expect(intake.schedule("report", undefined, options)).resolves.toMatchObject({
      data: null,
      repeatInterval: "@daily",
    });
  });

  describe("a second call with the same key", () => {
    const NOW = Date.UTC(2026, 0, 1, 12);
    const NEXT_NOON_IN_BERLIN = new Date("2026-01-02T11:00:00Z");
    const LATER = new Date(NOW + 60_000);
    const PAST = new Date(NOW - 60_000);

    const prepare = async () => {
      const { clock, advance } = createManualClock(NOW);
      const suiteResult = await suite.create({ clock });
      const { monque } = suiteResult;
      const options = { cron: "0 9 * * *", timezone: "UTC", uniqueKey: "key", priority: 3 };
      const first = await monque.schedule("report", { version: 1 }, options);
      advance(1000);

      return { ...suiteResult, first, options };
    };

    const changed = { cron: "0 12 * * *", timezone: "Europe/Berlin", uniqueKey: "key" };

    it("changes the job, and keeps its ID and its priority", async () => {
      const { monque, collection, first } = await prepare();
      const second = await monque.schedule("report", { version: 2 }, changed);
      expect(second).toStrictEqual({
        ...first,
        data: { version: 2 },
        repeatInterval: "0 12 * * *",
        timezone: "Europe/Berlin",
        nextRunAt: NEXT_NOON_IN_BERLIN,
        updatedAt: new Date(NOW + 1000),
      });
      await expect(collection.find().toArray()).resolves.toStrictEqual([second]);

      const third = await monque.schedule("report", null, {
        cron: "0 12 * * *",
        uniqueKey: "key",
        priority: 9,
      });

      expect(third).toMatchObject({ data: null, priority: 9 });
      expect(third).not.toHaveProperty("timezone");
    });

    it("changes nothing if the options are the same", async () => {
      const { monque, collection, first, options } = await prepare();
      await expect(monque.schedule("report", { version: 1 }, options)).resolves.toStrictEqual(
        first,
      );
      await expect(collection.find().toArray()).resolves.toStrictEqual([first]);
    });

    it.each([
      { reason: "the cron expression is the same", fields: { nextRunAt: LATER }, same: true },
      { reason: "the job is due", fields: { nextRunAt: PAST }, same: false },
      { reason: "a retry waits", fields: { nextRunAt: LATER, failCount: 1 }, same: false },
      {
        // The clock of this scheduler can be behind that of the worker.
        reason: "the job runs",
        fields: { nextRunAt: LATER, status: JobStatus.PROCESSING },
        same: false,
      },
    ])("keeps the date if $reason", async ({ fields, same }) => {
      const { monque, collection, options } = await prepare();
      await collection.updateOne({}, { $set: fields });
      const second = await monque.schedule("report", { version: 2 }, same ? options : changed);
      expect(second).toMatchObject({ ...fields, data: { version: 2 } });
      expect(second.repeatInterval).toBe((same ? options : changed).cron);
    });

    it("adds one job, also if many calls run at the same time", async () => {
      const { monque, collection } = await suite.create();
      const options = { cron: "@daily", uniqueKey: "key" };

      const calls = Array.from(
        { length: 20 },
        async () => await monque.schedule("report", {}, options),
      );

      const jobs = await Promise.all(calls);
      expect(new Set(jobs.map(({ _id }) => String(_id))).size).toBe(1);
      await expect(collection.countDocuments()).resolves.toBe(1);
    });

    it("adds a new job after the old one failed for good", async () => {
      const { monque, collection, first, options } = await prepare();
      await collection.updateOne({}, { $set: { status: JobStatus.FAILED } });
      const second = await monque.schedule("report", {}, options);
      expect(second._id).not.toStrictEqual(first._id);
    });

    it("does not turn a job that runs once into a recurring one", async () => {
      const { monque } = await suite.create();
      const job = await monque.enqueue("report", { version: 1 }, { uniqueKey: "key" });

      const error = {
        name: "JobStateError",
        jobId: String(job._id),
        attemptedAction: "schedule",
      };

      await expect(monque.schedule("report", {}, changed)).rejects.toMatchObject(error);
      await getMongoClient().withSession(async (session) => {
        const scheduling = session.withTransaction(
          async () => await monque.schedule("report", {}, { ...changed, session }),
        );

        await expect(scheduling).rejects.toMatchObject(error);
      });
      await expect(monque.getJob(job._id)).resolves.toStrictEqual(job);
    });

    it("keeps the date of a run that gets due while the scheduler initializes", async () => {
      const { collection: jobs, first } = await prepare();
      const collection = suite.db.collection(jobs.collectionName);
      const { clock, advance } = createManualClock(NOW);

      const intake = new JobIntake({
        ...createMockContext(),
        collection,
        clock,
        ensureReady: async () => {
          advance(first.nextRunAt.getTime() - NOW);
          await Promise.resolve();
        },
      });

      const second = await intake.schedule("report", {}, changed);
      expect(second).toMatchObject({ nextRunAt: first.nextRunAt, repeatInterval: changed.cron });
    });
  });
});
