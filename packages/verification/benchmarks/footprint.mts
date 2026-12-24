import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { z } from "zod";

import rootManifest from "../../../package.json" with { type: "json" };
import { packStages, stagePackages } from "../../../scripts/verification/pack-release.mts";
import { median } from "./statistics.mts";

const core = "@monque/core";
const { mongodb, express } = rootManifest.workspaces.catalog;
const importRuns = 7;
const root = path.resolve(import.meta.dirname, "../../..");

// Load MongoDB first, so that the numbers cover only what Monque adds.
const importProbe = `
await import("mongodb");
global.gc();
const heap = process.memoryUsage().heapUsed;
const started = performance.now();
await import("${core}");
const importMs = performance.now() - started;
global.gc();
console.log(JSON.stringify({ importMs, heapMb: (process.memoryUsage().heapUsed - heap) / 1e6 }));
`;

const probeSchema = z.object({ importMs: z.number(), heapMb: z.number() });

const round = (value: number) => Math.round(value * 10) / 10;

const execute = (directory: string, command: string, args: string[]) =>
  execFileSync(command, args, { cwd: directory, encoding: "utf-8" });

const install = async (directory: string, dependencies: Record<string, string>) => {
  await mkdir(directory);
  await writeFile(
    path.join(directory, "package.json"),
    JSON.stringify({ private: true, type: "module", dependencies }),
  );
  execute(directory, "npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund"]);

  const [kilobytes] = execute(directory, "du", ["-sk", "node_modules"]).split("\t");

  return round(Number(kilobytes) / 1024);
};

const measureImport = (directory: string) => {
  const samples = Array.from({ length: importRuns }, () =>
    probeSchema.parse(
      JSON.parse(
        execute(directory, process.execPath, [
          "--expose-gc",
          "--input-type=module",
          "--eval",
          importProbe,
        ]),
      ),
    ),
  );

  return {
    importMs: round(median(samples.map((sample) => sample.importMs))),
    heapMb: round(median(samples.map((sample) => sample.heapMb))),
  };
};

const measureBundle = async (directory: string) => {
  await writeFile(
    path.join(directory, "entry.mjs"),
    `import { Monque } from "${core}";\nconsole.log(Monque);\n`,
  );

  execute(directory, "bun", [
    "build",
    "entry.mjs",
    "--minify",
    "--target=node",
    "--external=mongodb",
    "--outfile=bundle.mjs",
  ]);

  const bundle = await readFile(path.join(directory, "bundle.mjs"));

  return round(gzipSync(bundle).byteLength / 1024);
};

const [publishedVersion] = process.argv.slice(2);
const directory = await mkdtemp(path.join(tmpdir(), "monque-footprint-"));

try {
  const archives =
    publishedVersion === undefined
      ? packStages(
          await stagePackages(root, ["core", "management", "management-express"], directory),
          directory,
        )
      : { [core]: publishedVersion };

  const coreDirectory = path.join(directory, "core");

  const coreInstallMb = await install(coreDirectory, {
    [core]: archives[core] ?? "",
    mongodb,
  });

  const result = {
    version: publishedVersion ?? "workspace",
    node: process.version,
    coreInstallMb,
    ...measureImport(coreDirectory),
    bundleGzipKb: await measureBundle(coreDirectory),
    ...(publishedVersion === undefined && {
      expressInstallMb: await install(path.join(directory, "express"), {
        ...archives,
        express,
        mongodb,
      }),
    }),
  };

  console.log(JSON.stringify(result, null, 2));
} finally {
  await rm(directory, { recursive: true, force: true });
}
