import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MongoDBContainer } from "@testcontainers/mongodb";

import { cpuSampleSchema, median } from "./statistics.mts";

interface BuildSamples {
  entry: string;
  cpuMs: number[];
  commands: number[];
}

const rounds = 10;
const roundScript = fileURLToPath(new URL("cpu-round.mts", import.meta.url));

const entries = process.argv.slice(2);

const builds =
  entries.length === 0 ? [fileURLToPath(import.meta.resolve("@monque/core"))] : entries;

const summarize = (values: number[]) => ({
  median: Number(median(values).toFixed(3)),
  min: Number(Math.min(...values).toFixed(3)),
  max: Number(Math.max(...values).toFixed(3)),
});

const container = await new MongoDBContainer("mongo:8").start();

try {
  const uri = `${container.getConnectionString()}/?directConnection=true`;

  const samples = builds.map((entry): BuildSamples => ({
    entry,
    cpuMs: [],
    commands: [],
  }));

  // Alternate the builds so that background load affects all of them.
  for (let round = 0; round < rounds; round += 1) {
    for (const sample of samples) {
      const output = execFileSync(process.execPath, [roundScript, uri, sample.entry], {
        encoding: "utf-8",
        timeout: 300_000,
      });

      const { cpuMsPerJob, commandsPerJob } = cpuSampleSchema.parse(JSON.parse(output));
      sample.cpuMs.push(cpuMsPerJob);
      sample.commands.push(commandsPerJob);
    }
  }

  console.log(
    JSON.stringify(
      {
        rounds,
        node: process.version,
        builds: samples.map(({ entry, cpuMs, commands }) => ({
          entry,
          cpuMsPerJob: summarize(cpuMs),
          commandsPerJob: summarize(commands),
        })),
      },
      null,
      2,
    ),
  );
} finally {
  await container.stop();
}
