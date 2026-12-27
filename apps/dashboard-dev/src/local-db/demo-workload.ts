import { setTimeout } from "node:timers/promises";
import type { Monque } from "@monque/core";

const demoScheduleJobName = "demo-schedule";
const demoBatchJobName = "demo-batch";
const BATCH_INTERVAL = 15_000;
const BATCHES_PER_MINUTE = 4;
const demoSource = "dashboard-demo";

const startDemoWorkload = async (monque: Monque): Promise<void> => {
  monque.register("demo-email", async () => {
    await setTimeout(4000);
  });
  monque.register("demo-report", async () => {
    await setTimeout(6000);
  });
  monque.register("demo-webhook", async (job) => {
    await setTimeout(3000);

    if (job.failCount === 0) {
      throw new Error("Demo webhook timed out; the next attempt succeeds.");
    }
  });
  monque.register("demo-failure", async () => {
    await setTimeout(2000);
    throw new Error("Demo failure: the destination is unavailable.");
  });
  monque.register(demoScheduleJobName, async () => {
    const currentBatch = Math.floor(Date.now() / BATCH_INTERVAL);
    await Promise.all(
      Array.from({ length: BATCHES_PER_MINUTE }, async (_, index) => {
        const runAt = new Date((currentBatch + index) * BATCH_INTERVAL);

        return await monque.enqueue(
          demoBatchJobName,
          { source: demoSource },
          { runAt, uniqueKey: runAt.toISOString() },
        );
      }),
    );
  });
  monque.register(demoBatchJobName, async (job) => {
    const batch = `${String(job._id)}:${job.nextRunAt.toISOString()}`;
    await Promise.all(
      ["demo-email", "demo-report", "demo-webhook", "demo-failure"].map(
        async (name) =>
          await monque.enqueue(name, { source: demoSource, batch }, { uniqueKey: batch }),
      ),
    );
  });
  // Batches that an earlier run planned would all start at once.
  await monque.deleteJobs({ name: demoBatchJobName });
  await monque.schedule(
    "* * * * *",
    demoScheduleJobName,
    { source: demoSource },
    {
      uniqueKey: "dashboard-demo-recurring",
    },
  );
  await monque.enqueue(
    demoScheduleJobName,
    { source: demoSource },
    {
      uniqueKey: "dashboard-demo-startup",
    },
  );
  await monque.start();
};

export { startDemoWorkload };
