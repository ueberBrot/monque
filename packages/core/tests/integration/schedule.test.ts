import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { uniqueCollectionName, useSchedulers } from "@test-utils/test-utils.js";
import { createManualClock } from "@tests/setup/clock.js";

describe("schedule", () => {
  const suite = useSchedulers("schedule");

  it("keeps the times, the timezone and the priority of a job that another scheduler runs", async () => {
    // New York changes to summer time on 8 March.
    const { clock, advance } = createManualClock(Date.UTC(2026, 2, 7));

    const options = {
      clock,
      collectionName: uniqueCollectionName("schedule"),
      baseRetryInterval: 1000,
      random: () => 0.5,
    };

    const { monque: producer } = await suite.create(options);
    const { monque: worker } = await suite.create(options);

    const { _id, nextRunAt } = await producer.schedule(
      "0 9 * * *",
      "report",
      {},
      { timezone: "America/New_York" },
    );

    expect(nextRunAt).toStrictEqual(new Date("2026-03-07T14:00:00Z"));
    await producer.setJobPriority(_id.toHexString(), -4);
    const failed: PromiseWithResolvers<void> = Promise.withResolvers();
    const completed: PromiseWithResolvers<void> = Promise.withResolvers();
    worker.once("job:fail", () => {
      failed.resolve();
    });
    worker.once("job:complete", () => {
      completed.resolve();
    });
    worker.register("report", ({ failCount }) => {
      if (failCount === 0) {
        throw new Error("Failed once");
      }
    });
    advance(14 * 3_600_000);
    worker.start();
    await failed.promise;
    await expect(producer.getJob(_id)).resolves.toMatchObject({
      nextRunAt: new Date("2026-03-07T14:00:02Z"),
      priority: -4,
      failCount: 1,
    });
    advance(2000);
    await completed.promise;
    await expect(producer.getJob(_id)).resolves.toMatchObject({
      nextRunAt: new Date("2026-03-08T13:00:00Z"),
      timezone: "America/New_York",
      priority: -4,
      failCount: 0,
      status: JobStatus.PENDING,
    });
  });
});
