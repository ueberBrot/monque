import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPackages, resolvePackage, writePackage } from "taze";
import { assert, describe, expect, it } from "vite-plus/test";

import config from "../../../taze.config.ts";

describe("Taze", () => {
  it("updates development dependencies without dropping published ranges", async () => {
    const cwd = await mkdtemp(path.join(tmpdir(), "monque-taze-"));
    const manifest = path.join(cwd, "package.json");
    const options = { ...config, cwd, write: true };

    const fixture = {
      name: "adapter",
      dependencies: { effect: "catalog:runtime", "cron-parser": "^5.10.2" },
      devDependencies: { tooling: "^1.0.0" },
      peerDependencies: { mongodb: "catalog:peers" },
      workspaces: {
        packages: [],
        catalog: { tooling: "^1.0.0" },
        catalogs: { runtime: { effect: "~4.2.1" }, peers: { mongodb: "^6 || ^7" } },
      },
    };

    try {
      await writeFile(manifest, JSON.stringify(fixture));
      await writeFile(path.join(cwd, "bun.lock"), "{}");
      const packages = await loadPackages(options);
      expect(packages.map((pkg) => pkg.name).toSorted()).toStrictEqual([
        "adapter",
        "bun-catalog:default",
      ]);
      const adapter = packages.find((pkg) => pkg.name === fixture.name);
      assert.ok(adapter);
      expect(adapter.deps.filter((dep) => dep.update).map((dep) => dep.name)).toStrictEqual([
        "tooling",
      ]);

      // Resolve offline, then simulate the user's selection in Taze.
      await resolvePackage(adapter, options, () => false);
      const tooling = adapter.resolved.find((dep) => dep.name === "tooling");
      assert.ok(tooling);
      tooling.update = true;
      tooling.targetVersion = "^1.1.0";
      await writePackage(adapter, options);
      expect(JSON.parse(await readFile(manifest, "utf-8"))).toStrictEqual({
        ...fixture,
        devDependencies: { tooling: "^1.1.0" },
      });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
