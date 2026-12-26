import { describe, expect, it } from "vite-plus/test";

import type { Job } from "@/index";
import { minutesFromNow, useSchedulers, waitFor } from "@test-utils/test-utils";
import { JobFactory } from "@tests/factories";

describe("job priority", () => {
  const suite = useSchedulers("priority");

  it("runs due jobs by priority, then by date, then by ID", async () => {
    const { monque, collection } = await suite.create({ defaultWorkerConcurrency: 1 });

    // Schedulers before 1.18 stored no priority. The IDs and the insertions have the opposite order.
    const groups = [undefined, -3, 0, 7].flatMap((priority) =>
      [-1, -2].map((minutes) =>
        JobFactory.buildList(2, { name: "work", nextRunAt: minutesFromNow(minutes) }).map(
          ({ priority: _priority, ...job }) =>
            priority === undefined ? job : { ...job, priority },
        ),
      ),
    );

    await collection.insertMany([
      ...groups.flat(),
      JobFactory.build({ name: "work", nextRunAt: minutesFromNow(60), priority: 100 }),
    ]);
    const received: Job[] = [];
    monque.register("work", (job) => {
      received.push(job);
    });
    monque.start();
    await waitFor(() => received.length === 16);

    expect(received.map(({ _id, priority }) => ({ _id, priority }))).toStrictEqual(
      groups
        .toReversed()
        .flat()
        .map((job) => ({ _id: job._id, priority: "priority" in job ? job.priority : 0 })),
    );
  });
});
