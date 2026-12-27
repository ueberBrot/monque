import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, globSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";
import type { StartedMongoDBContainer } from "@testcontainers/mongodb";
import { MongoDBContainer } from "@testcontainers/mongodb";
import { assert, it, describe } from "vitest";
import { z } from "zod";

import rootManifest from "../../package.json" with { type: "json" };
import { isEffectPackage } from "../../scripts/ci/effect-packages.mts";
import { listPackages, packRelease } from "../../scripts/verification/pack-release.mts";

const npmInstall = ["install", "--strict-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund"];

describe("isolated package consumption", () => {
  it("packed package compatibility matrix", async ({ signal: testSignal }) => {
    const root = nodePath.resolve(import.meta.dirname, "../..");

    const packageNames = listPackages(root).filter((name) => {
      const manifest: unknown = JSON.parse(
        readFileSync(nodePath.join(root, "packages", name, "package.json"), "utf-8"),
      );

      return !z.object({ private: z.boolean().default(false) }).parse(manifest).private;
    });

    const effectConsumer = "effect-consumer.test.mts";
    const entries = "consumer-entries.mts";
    const esmTypes = "consumer-types.mts";
    const cjsTypes = "consumer-types.cts";

    const cancellation = new AbortController();

    const signalHandlers = ["SIGINT", "SIGTERM"].map((signal) => ({
      signal,
      handler: () => {
        cancellation.abort(new Error(`Received ${signal}`));
      },
    }));

    for (const { signal, handler } of signalHandlers) {
      process.once(signal, handler);
    }

    testSignal.addEventListener("abort", () => {
      cancellation.abort(testSignal.reason);
    });

    const lockSchema = z.object({
      packages: z.record(z.string(), z.object({ name: z.string().optional() })),
    });

    const sourceMapSchema = z.object({ sources: z.array(z.string()).min(1) });

    const run = async (
      command: string,
      commandArgs: string[],
      cwd: string,
      env: NodeJS.ProcessEnv = {},
    ) => {
      cancellation.signal.throwIfAborted();

      const child = spawn(command, commandArgs, {
        cwd,
        env: { ...process.env, ...env },
        stdio: "inherit",
        detached: true,
      });

      // Stop descendants before deleting their install or shutting down MongoDB.
      const killGroup = () => {
        if (child.pid === undefined) {
          return;
        }

        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          // The command has just ended.
        }
      };

      const line = [command, ...commandArgs].join(" ");

      const timeout = setTimeout(() => {
        cancellation.abort(new Error(`${line} exceeded three minutes`));
      }, 180_000);

      cancellation.signal.addEventListener("abort", killGroup, { once: true });

      try {
        await once(child, "close");
        cancellation.signal.throwIfAborted();
        assert.strictEqual(
          child.exitCode,
          0,
          `${line} exited with ${child.signalCode ?? child.exitCode}`,
        );
      } finally {
        clearTimeout(timeout);
        cancellation.signal.removeEventListener("abort", killGroup);
      }
    };

    const checkTypes = async (directory: string, ...files: string[]) => {
      await run(
        nodePath.join(root, "node_modules/.bin/effect-tsgo"),
        [
          "tsrs",
          "--noEmit",
          "--strict",
          "--module",
          "nodenext",
          "--target",
          "es2023",
          "--types",
          "node",
          ...files,
        ],
        directory,
      );
    };

    const scratch = await mkdtemp(nodePath.join(tmpdir(), "monque-consumer-"));

    const createConsumer = async (
      name: string,
      manifest: { dependencies: Record<string, string>; overrides?: Record<string, string> },
      files: string[] = [],
    ) => {
      const directory = nodePath.join(scratch, name);
      await mkdir(directory);
      await writeFile(
        nodePath.join(directory, "package.json"),
        JSON.stringify({ private: true, type: "module", ...manifest }),
      );
      await Promise.all(
        files.map(async (file) => {
          await copyFile(nodePath.join(import.meta.dirname, file), nodePath.join(directory, file));
        }),
      );

      return directory;
    };

    let container: StartedMongoDBContainer | undefined;

    try {
      const tarballs = await packRelease(root, packageNames, scratch);

      const cases = [
        { name: "current", mongodb: "7.8.0" },
        { name: "mongodb-6", mongodb: "6.22.0" },
      ];

      const mongoContainer = await new MongoDBContainer("mongo:8").start();
      container = mongoContainer;

      const verifyTelemetry = async (api: string, sdk: string) => {
        const filename = "telemetry-consumer.mts";

        const directory = await createConsumer(
          `telemetry-${sdk}`,
          {
            dependencies: {
              "@monque/core": tarballs["@monque/core"],
              "@opentelemetry/api": api,
              "@opentelemetry/sdk-metrics": sdk,
              "@types/node": rootManifest.workspaces.catalog["@types/node"],
              mongodb: "7.8.0",
            },
          },
          [filename],
        );

        await run("npm", npmInstall, directory);
        await checkTypes(directory, filename);
        await run("node", [filename], directory, {
          MONQUE_VERIFY_URI: mongoContainer.getConnectionString(),
        });
      };

      const verifyInstallWithoutEffect = async () => {
        const packages = Object.fromEntries(
          Object.entries(tarballs).filter(([name]) => !isEffectPackage(name)),
        );

        const directory = await createConsumer("without-effect", {
          dependencies: packages,
          overrides: packages,
        });

        await run("npm", npmInstall, directory);

        const lock = lockSchema.parse(
          JSON.parse(await readFile(nodePath.join(directory, "package-lock.json"), "utf-8")),
        );

        assert.deepEqual(
          Object.entries(lock.packages)
            // npm writes the name only if it differs from the folder, as for an alias.
            .map(([folder, { name }]) => name ?? folder.split("node_modules/").at(-1) ?? "")
            .filter(isEffectPackage),
          [],
          "Only the Effect packages may install Effect",
        );
      };

      // The current case upgrades this collection.
      const writeLegacyJobs = async () => {
        const filename = "legacy-jobs.mts";

        const directory = await createConsumer(
          "legacy",
          { dependencies: { "@monque/core": "1.16.0", mongodb: "7.8.0" } },
          [filename],
        );

        await run("bun", ["install", "--ignore-scripts"], directory);
        await run("node", [filename], directory, {
          MONQUE_VERIFY_URI: mongoContainer.getConnectionString(),
          MONQUE_VERIFY_SCRATCH: scratch,
        });
      };

      await verifyInstallWithoutEffect();
      await writeLegacyJobs();
      await verifyTelemetry("1.9.0", "2.0.0");
      await verifyTelemetry("1.10.0", "3.0.0");

      const verifyCase = async (scenario: (typeof cases)[number]) => {
        const dependencies = new Map(Object.entries(tarballs));
        dependencies.set("@orpc/client", rootManifest.workspaces.catalog["@orpc/client"]);
        dependencies.set("vitest", rootManifest.workspaces.catalog.vitest);
        dependencies.set("@effect/vitest", rootManifest.workspaces.catalog["@effect/vitest"]);
        dependencies.set("express", "5.2.1");
        dependencies.set("effect", rootManifest.workspaces.catalog.effect);
        dependencies.set("mongodb", scenario.mongodb);
        dependencies.set("@types/node", rootManifest.workspaces.catalog["@types/node"]);
        dependencies.set("@types/express", rootManifest.workspaces.catalog["@types/express"]);
        dependencies.set("@opentelemetry/api", "^1.10.0");
        dependencies.set("rxjs", "^7.8.2");

        dependencies.set("@tsed/core", "8.41.2");
        dependencies.set("@tsed/di", "8.41.2");
        dependencies.set("@tsed/platform-http", "8.41.2");

        if (scenario.name === "current") {
          dependencies.set("@tsed/mongoose", "8.41.2");
          dependencies.set("mongoose", "9.12.0");
        }

        const directory = await createConsumer(
          scenario.name,
          {
            dependencies: Object.fromEntries(dependencies),
            // Resolve transitive Monque imports to the same packages as the scenario.
            overrides: Object.fromEntries(
              dependencies.entries().filter(([name]) => name.startsWith("@monque/")),
            ),
          },
          ["consumer-app.test.mts", "consumer-mongodb.mts", effectConsumer, entries, esmTypes],
        );

        await copyFile(
          nodePath.join(import.meta.dirname, esmTypes),
          nodePath.join(directory, cjsTypes),
        );
        await run("bun", ["install", "--ignore-scripts"], directory);
        // Every Monque package must come from this install, even when a workspace is nearby.
        const consumerDirectory = await realpath(directory);
        await Promise.all(
          dependencies
            .keys()
            .filter((dependencyName) => dependencyName.startsWith("@monque/"))
            .map(async (dependencyName) => {
              const installed = await realpath(
                nodePath.join(directory, "node_modules", dependencyName),
              );

              assert.ok(
                installed.startsWith(`${consumerDirectory}/`),
                `${dependencyName} escaped the consumer install`,
              );

              // Editors follow these maps from a type to the source in the package.
              const maps = globSync("dist/**/*.d.{mts,cts}.map", { cwd: installed });
              assert.ok(maps.length > 0, `${dependencyName} has no declaration maps`);

              for (const file of maps) {
                const map = nodePath.join(installed, file);
                const { sources } = sourceMapSchema.parse(JSON.parse(readFileSync(map, "utf-8")));

                for (const source of sources) {
                  assert.ok(
                    existsSync(nodePath.resolve(nodePath.dirname(map), source)),
                    `${dependencyName}/${file} names the missing source ${source}`,
                  );
                }
              }
            })
            .toArray(),
        );

        await run("node", ["node_modules/vitest/vitest.mjs", "run", effectConsumer], directory, {
          MONQUE_VERIFY_URI: mongoContainer.getConnectionString(),
        });
        await checkTypes(directory, esmTypes, cjsTypes);
        await run("node", [entries], directory);

        await run(
          "node",
          ["node_modules/vitest/vitest.mjs", "run", "consumer-app.test.mts"],
          directory,
          {
            MONQUE_VERIFY_CASE: scenario.name,
            MONQUE_VERIFY_URI: mongoContainer.getConnectionString(),
            MONQUE_VERIFY_SCRATCH: scratch,
            MONQUE_VERIFY_MONGODB: scenario.mongodb,
          },
        );
      };

      for (const scenario of cases) {
        // oxlint-disable-next-line no-await-in-loop -- The cases share one MongoDB server.
        await verifyCase(scenario);
      }
    } finally {
      for (const { signal, handler } of signalHandlers) {
        process.off(signal, handler);
      }

      try {
        await container?.stop();
      } finally {
        await rm(scratch, { recursive: true, force: true });
      }
    }
  }, 600_000);
});
