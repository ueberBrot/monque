import { describe, expect, it } from "vite-plus/test";

import { JobStatus } from "@/jobs";
import { minutesFromNow, useSchedulers, waitFor } from "@test-utils/test-utils.js";
import { JobFactory } from "@tests/factories/job.factory.js";
import { createManualClock } from "@tests/setup/clock.js";

describe("job retention", () => {
  const suite = useSchedulers("retention");

  it("deletes finished jobs once they are older than the retention of their status", async () => {
    const { clock, advance } = createManualClock(Date.now());
    const jobRetention = { completed: 60_000, cancelled: 0, interval: 1 };
    const { monque, collection } = await suite.create({ clock, jobRetention });

    const jobs = Object.values(JobStatus).flatMap((status) =>
      [-2, -0.5].map((age) =>
        JobFactory.build({
          status,
          name: `${status} ${age}`,
          createdAt: minutesFromNow(-2),
          updatedAt: minutesFromNow(age),
        }),
      ),
    );

    const kept = jobs
      .map(({ name }) => name)
      .filter((name) => !/^cancelled|^completed -2/u.test(name));

    const isClean = async () => (await collection.countDocuments()) === kept.length;
    await collection.insertMany(jobs);
    await monque.start();
    await waitFor(isClean);
    await collection.insertOne(JobFactory.build({ status: "completed", updatedAt: new Date(0) }));
    // A cleanup does nothing while the response of the previous one is on its way.
    await waitFor(async () => {
      advance(1);

      return await isClean();
    });

    await expect(collection.distinct("name")).resolves.toStrictEqual(kept.toSorted());
  });
});
