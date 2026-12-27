import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import type { Monque } from "@monque/core";
import { MongoClient } from "mongodb";
import { z } from "zod";

const jobs = 2000;
const jobName = "cpu-round";

const coreModuleSchema = z.object({ Monque: z.custom<typeof Monque>() });

const drain = async (client: MongoClient, MonqueClass: typeof Monque) => {
  const db = client.db(`monque_cpu_${randomUUID().replaceAll("-", "")}`);
  const monque = new MonqueClass(db, { pollInterval: 100 });

  try {
    await monque.initialize();
    await monque.enqueueMany(
      Array.from({ length: jobs }, (_, index) => ({ job: jobName, data: { index } })),
    );

    const finished = Promise.withResolvers<undefined>();
    const started: string[] = [];
    let completed = 0;
    let commands = 0;

    const countCommand = () => {
      commands += 1;
    };

    monque.on("job:complete", () => {
      completed += 1;

      if (completed === jobs) {
        finished.resolve(undefined);
      }
    });
    // A 1.x build emits `job:error` instead, so its scheduler errors do not stop this benchmark.
    monque.on("scheduler:error", ({ error }) => {
      finished.reject(error);
    });
    monque.on("job:fail", ({ error }) => {
      finished.reject(error);
    });
    monque.register(
      jobName,
      ({ _id }) => {
        started.push(String(_id));
      },
      { concurrency: 10 },
    );
    client.on("commandStarted", countCommand);
    const before = process.cpuUsage();
    await monque.start();
    await finished.promise;
    const { user, system } = process.cpuUsage(before);
    client.off("commandStarted", countCommand);
    assert.equal(started.length, jobs, "Each Job must start exactly once");
    assert.equal(new Set(started).size, jobs, "No Job may start twice");

    return { cpuMsPerJob: (user + system) / 1000 / jobs, commandsPerJob: commands / jobs };
  } finally {
    await monque.stop();
    await db.dropDatabase();
  }
};

const [uri, entry] = z.tuple([z.string(), z.string()]).parse(process.argv.slice(2));
const core = coreModuleSchema.parse(await import(pathToFileURL(entry).href));
const client = await new MongoClient(uri).connect();
const monitored = await new MongoClient(uri, { monitorCommands: true }).connect();

try {
  // Warm up first. Count commands separately, because monitoring costs CPU time.
  await drain(client, core.Monque);
  const { cpuMsPerJob } = await drain(client, core.Monque);
  const { commandsPerJob } = await drain(monitored, core.Monque);
  console.log(JSON.stringify({ cpuMsPerJob, commandsPerJob }));
} finally {
  await Promise.all([client.close(), monitored.close()]);
}
