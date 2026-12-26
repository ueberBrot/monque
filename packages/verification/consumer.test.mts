import { spawn } from "node:child_process";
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
import { packRelease } from "../../scripts/verification/pack-release.mts";

describe("isolated package consumption", () => {
  it("packed package compatibility matrix", async () => {
    const root = nodePath.resolve(import.meta.dirname, "../..");

    const packageNames = globSync("packages/*/package.json", { cwd: root })
      .filter((file) => {
        const manifest: unknown = JSON.parse(readFileSync(nodePath.join(root, file), "utf-8"));

        return !z.object({ private: z.boolean().default(false) }).parse(manifest).private;
      })
      .map((file) => nodePath.basename(nodePath.dirname(file)));

    const driver = process.env.MONQUE_VERIFY_MONGODB;
    assert.ok(
      driver === undefined || driver === "6.22.0" || driver === "7.8.0",
      "Unsupported MongoDB version",
    );

    const effectConsumer = "effect-consumer.test.mts";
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

    const commandErrorSchema = z
      .unknown()
      .transform((reason) =>
        reason instanceof Error ? reason : new Error("Consumer command failed", { cause: reason }),
      );

    const lockSchema = z.object({
      packages: z.record(z.string(), z.object({ name: z.string().optional() })),
    });

    const packageManifestSchema = z.object({ name: z.string(), version: z.string() });
    const sourceMapSchema = z.object({ sources: z.array(z.string()).min(1) });

    const run = async (
      command: string,
      commandArgs: string[],
      cwd: string,
      env: NodeJS.ProcessEnv = {},
    ) => {
      cancellation.signal.throwIfAborted();
      const { promise, resolve, reject } = Promise.withResolvers<null>();
      {
        const useProcessGroup = process.platform !== "win32";

        const child = spawn(command, commandArgs, {
          cwd,
          env: { ...process.env, ...env },
          stdio: "inherit",
          detached: useProcessGroup,
        });

        let failure: Error | undefined;
        let escalation: ReturnType<typeof setTimeout> | undefined;

        const kill = (signal: NodeJS.Signals) => {
          if (child.pid === undefined || child.pid === 0) {
            return;
          }

          try {
            if (useProcessGroup) {
              process.kill(-child.pid, signal);
            } else {
              child.kill(signal);
            }
          } catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ESRCH")) {
              failure ??= commandErrorSchema.parse(error);
            }
          }
        };

        const stop = (reason: Error) => {
          failure ??= reason;
          kill("SIGTERM");
          escalation ??= setTimeout(() => {
            kill("SIGKILL");
          }, 2000);
        };

        const onAbort = () => {
          stop(commandErrorSchema.parse(cancellation.signal.reason));
        };

        const timeout = setTimeout(() => {
          stop(new Error(`${command} exceeded ten minutes`));
        }, 600_000);

        cancellation.signal.addEventListener("abort", onAbort, { once: true });
        child.once("error", (error) => {
          failure ??= error;
        });
        child.once("close", (code, signal) => {
          // Stop descendants before deleting their install or shutting down MongoDB.
          if (failure !== undefined) {
            kill("SIGKILL");
          }

          clearTimeout(timeout);
          clearTimeout(escalation);
          cancellation.signal.removeEventListener("abort", onAbort);

          if (failure !== undefined) {
            reject(failure);
          } else if (code === 0) {
            resolve(null);
          } else {
            reject(new Error(`${command} ${commandArgs.join(" ")} exited with ${signal ?? code}`));
          }
        });
      }

      await promise;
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

    const verifyNativeConsumer = async (directory: string, uri: string): Promise<void> => {
      await copyFile(
        nodePath.join(import.meta.dirname, effectConsumer),
        nodePath.join(directory, effectConsumer),
      );
      await run("node", ["node_modules/vitest/vitest.mjs", "run", effectConsumer], directory, {
        MONQUE_VERIFY_URI: uri,
      });
      await checkTypes(directory, esmTypes, cjsTypes);
    };

    const scratch = await mkdtemp(nodePath.join(tmpdir(), "monque-consumer-"));
    const reportDirectory = nodePath.join(root, ".verification");

    await mkdir(reportDirectory, { recursive: true });

    await rm(nodePath.join(reportDirectory, "consumer.json"), { force: true });

    let container: StartedMongoDBContainer | undefined;

    try {
      const tarballs = await packRelease(root, packageNames, scratch);

      const versions = Object.fromEntries(
        await Promise.all(
          packageNames.map(async (name) => {
            const manifest = packageManifestSchema.parse(
              JSON.parse(
                await readFile(nodePath.join(scratch, "release", name, "package.json"), "utf-8"),
              ),
            );

            return [manifest.name, manifest.version] as const;
          }),
        ),
      );

      const cases = [
        { name: "current", mongodb: "7.8.0" },
        { name: "mongodb-6", mongodb: "6.22.0" },
      ].filter((scenario) => driver === undefined || scenario.mongodb === driver);

      const mongoContainer = await new MongoDBContainer("mongo:8").start();
      container = mongoContainer;

      const verifyTelemetry = async (api: string, sdk: string) => {
        const directory = nodePath.join(scratch, `telemetry-${sdk}`);
        const filename = "telemetry-consumer.mts";
        await mkdir(directory);
        await writeFile(
          nodePath.join(directory, "package.json"),
          JSON.stringify({
            private: true,
            type: "module",
            dependencies: {
              "@monque/core": tarballs["@monque/core"],
              "@opentelemetry/api": api,
              "@opentelemetry/sdk-metrics": sdk,
              "@types/node": rootManifest.workspaces.catalog["@types/node"],
              mongodb: driver ?? "7.8.0",
            },
          }),
        );
        await copyFile(
          nodePath.join(import.meta.dirname, filename),
          nodePath.join(directory, filename),
        );
        await run(
          "npm",
          ["install", "--strict-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund"],
          directory,
        );
        await checkTypes(directory, filename);
        await run("node", [filename], directory, {
          MONQUE_VERIFY_URI: mongoContainer.getConnectionString(),
        });
      };

      const verifyInstallWithoutEffect = async () => {
        const directory = nodePath.join(scratch, "without-effect");
        await mkdir(directory);

        const packages = Object.fromEntries(
          Object.entries(tarballs).filter(([name]) => !isEffectPackage(name)),
        );

        await writeFile(
          nodePath.join(directory, "package.json"),
          JSON.stringify({ private: true, dependencies: packages, overrides: packages }),
        );
        await run(
          "npm",
          ["install", "--strict-peer-deps", "--ignore-scripts", "--no-audit", "--no-fund"],
          directory,
        );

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
        const directory = nodePath.join(scratch, "legacy");
        const filename = "legacy-jobs.mts";
        await mkdir(directory);
        await writeFile(
          nodePath.join(directory, "package.json"),
          JSON.stringify({
            private: true,
            type: "module",
            dependencies: { "@monque/core": "1.16.0", mongodb: "7.8.0" },
          }),
        );
        await copyFile(
          nodePath.join(import.meta.dirname, filename),
          nodePath.join(directory, filename),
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

      const results: unknown[] = [];

      const verifyCase = async (index: number): Promise<void> => {
        const scenario = cases[index];

        if (scenario === undefined) {
          return;
        }

        const directory = nodePath.join(scratch, scenario.name);
        await mkdir(directory);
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

        await writeFile(
          nodePath.join(directory, "package.json"),
          JSON.stringify(
            {
              private: true,
              type: "module",
              dependencies: Object.fromEntries(dependencies),
              // Resolve transitive Monque imports to the same packages as the scenario.
              overrides: Object.fromEntries(
                dependencies.entries().filter(([name]) => name.startsWith("@monque/")),
              ),
            },
            null,
            2,
          ),
        );
        await copyFile(
          nodePath.join(import.meta.dirname, "consumer-app.test.mts"),
          nodePath.join(directory, "consumer-app.test.mts"),
        );
        await Promise.all(
          ["consumer-mongodb.mts", esmTypes, cjsTypes].map(async (filename) => {
            await copyFile(
              nodePath.join(import.meta.dirname, filename === cjsTypes ? esmTypes : filename),
              nodePath.join(directory, filename),
            );
          }),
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

        await verifyNativeConsumer(directory, mongoContainer.getConnectionString());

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

        const result: unknown = JSON.parse(
          await readFile(nodePath.join(directory, "result.json"), "utf-8"),
        );

        results.push(result);
        await verifyCase(index + 1);
      };

      await verifyCase(0);

      const report = {
        checkedAt: new Date().toISOString(),
        orchestrator: { node: process.versions.node },
        packages: versions,
        results,
      };

      await writeFile(
        nodePath.join(reportDirectory, "consumer.json"),
        `${JSON.stringify(report, null, 2)}\n`,
      );
      console.log(JSON.stringify(report, null, 2));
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
