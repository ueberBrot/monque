import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { packPublication } from "../../../scripts/verification/pack-publication.mts";
import { packRelease } from "../../../scripts/verification/pack-release.mts";

const expectPackedAdapter = (archive: string, version: string) => {
  const packed: unknown = JSON.parse(
    execFileSync("/usr/bin/tar", ["-xOf", archive, "package/package.json"], {
      encoding: "utf-8",
    }),
  );

  const files = execFileSync("/usr/bin/tar", ["-tf", archive], { encoding: "utf-8" });

  expect(files.split("\n")).toContain("package/dist/client/.vite/manifest.json");
  expect(packed).toMatchObject({
    version,
    dependencies: { "@fixture/renderer": "^1.2.3", effect: "~4.2.1" },
    peerDependencies: { "@fixture/core": "2.3.4", mongodb: "^6 || ^7" },
  });
};

describe("release packing", () => {
  it.each(["pending", "versioned", "versioned as a prerelease"])(
    "packs unchanged dependencies when the adapter release is %s",
    async (state) => {
      const directory = await mkdtemp(path.join(tmpdir(), "monque-pack-release-"));
      const root = path.join(directory, "workspace");
      const output = path.join(directory, "output");

      const adapter = {
        name: "@fixture/adapter",
        version: "1.0.0",
        dependencies: { "@fixture/renderer": "workspace:^", effect: "catalog:" },
        peerDependencies: { "@fixture/core": "workspace:*", mongodb: "catalog:peers" },
      };

      try {
        await mkdir(path.join(root, ".changeset"), { recursive: true });
        await writeFile(path.join(root, ".changeset/README.md"), "Changesets\n");
        await mkdir(output);
        await symlink(
          path.resolve(import.meta.dirname, "../../../node_modules"),
          path.join(root, "node_modules"),
        );
        await writeFile(
          path.join(root, "package.json"),
          JSON.stringify({
            name: "fixture",
            private: true,
            workspaces: {
              packages: ["packages/*"],
              catalog: { effect: "~4.2.1" },
              catalogs: { peers: { mongodb: "^6 || ^7" } },
            },
          }),
        );
        await writeFile(path.join(root, "bun.lock"), "{}\n");
        await writeFile(
          path.join(root, ".changeset/config.json"),
          JSON.stringify({
            baseBranch: "main",
            changelog: false,
            commit: false,
            fixed: [],
            linked: [],
            access: "public",
            updateInternalDependencies: "patch",
            ignore: [],
          }),
        );

        await Promise.all(
          Object.entries({
            adapter,
            renderer: { name: "@fixture/renderer", version: "1.2.3" },
            core: { name: "@fixture/core", version: "2.3.4" },
          }).map(async ([name, manifest]) => {
            await mkdir(path.join(root, "packages", name), { recursive: true });
            await writeFile(
              path.join(root, "packages", name, "package.json"),
              JSON.stringify(manifest),
            );
          }),
        );

        // An editor can leave a folder in packages/ that is not a package.
        await mkdir(path.join(root, "packages/.editor"));

        const assets = path.join(root, "packages/adapter/dist/client/.vite");
        await mkdir(assets, { recursive: true });
        await writeFile(path.join(assets, "manifest.json"), "{}");

        execFileSync("/usr/bin/git", ["init", "--initial-branch=main"], {
          cwd: root,
          stdio: "pipe",
        });
        execFileSync(
          "/usr/bin/git",
          ["add", "package.json", "bun.lock", "packages", ".changeset"],
          {
            cwd: root,
          },
        );
        execFileSync(
          "/usr/bin/git",
          [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "--no-verify",
            "-m",
            "Fixture",
          ],
          { cwd: root, stdio: "pipe" },
        );

        const version = state === "versioned as a prerelease" ? "1.0.1-next.0" : "1.0.1";
        const changeset = '---\n"@fixture/adapter": patch\n---\n\nUpdate adapter.\n';

        if (state === "versioned as a prerelease") {
          await mkdir(path.join(root, ".changeset/pre"));
          await writeFile(path.join(root, ".changeset/pre/adapter.md"), changeset);
          await writeFile(
            path.join(root, ".changeset/pre.json"),
            JSON.stringify({ mode: "pre", tag: "next" }),
          );
        }

        if (state === "pending") {
          await writeFile(path.join(root, ".changeset/adapter.md"), changeset);
        } else {
          execFileSync("/usr/bin/git", ["checkout", "-b", "release"], { cwd: root, stdio: "pipe" });
          adapter.version = version;
          await writeFile(
            path.join(root, "packages/adapter/package.json"),
            JSON.stringify(adapter),
          );
        }

        const archives = await packRelease(root, ["adapter"], output);
        const archive = z.string().parse(archives[adapter.name]);

        expectPackedAdapter(archive, version);

        const plan = path.join(directory, "publish-plan.json");
        const release = { kind: "publish", name: adapter.name, version: adapter.version };

        await writeFile(plan, JSON.stringify({ version: 1, plan: [[release]] }));
        await packPublication(root, plan, output);

        expectPackedAdapter(
          path.join(output, `packages/fixture-adapter-${adapter.version}.tgz`),
          adapter.version,
        );

        expect(
          JSON.parse(await readFile(path.join(root, "packages/adapter/package.json"), "utf-8")),
        ).toStrictEqual(adapter);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    30_000,
  );
});
