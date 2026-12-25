import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

import { isEffectPackage, resolveAlias } from "../effect-packages.mts";

const dependencies = z.record(z.string(), z.string()).default({});

const manifestSchema = z.object({
  dependencies,
  name: z.string(),
  private: z.boolean().default(false),
  devDependencies: dependencies,
  optionalDependencies: dependencies,
  peerDependencies: dependencies,
});

const { workspaces } = z
  .object({
    workspaces: z.object({ catalog: dependencies, catalogs: z.record(z.string(), dependencies) }),
  })
  .parse(JSON.parse(readFileSync("package.json", "utf-8")));

const plainPackages = globSync("packages/*/package.json")
  .map((file) => manifestSchema.parse(JSON.parse(readFileSync(file, "utf-8"))))
  .filter((manifest) => !manifest.private && !isEffectPackage(manifest.name));

describe("published packages without Effect in their name", () => {
  it.each([
    ["effect", "^4.2.1", true],
    ["@effect/vitest", "catalog:", true],
    ["@orpc/effect", "catalog:", true],
    ["@monque/management-effect", "workspace:^", true],
    ["fx", "npm:effect@4.2.1", true],
    ["fx", "npm:@effect/platform@1.0.0", true],
    ["fx", "catalog:", true],
    ["platform", "catalog:runtime", true],
    ["mongodb", "catalog:", false],
    ["@radix-ui/react-use-layout-effect", "^1.0.0", false],
    ["@monque/core", "workspace:^", false],
  ])("%s at %s needs Effect: %s", (name, range, expected) => {
    const catalogs = {
      "": { fx: "npm:effect@4.2.1", mongodb: "^7.9.0" },
      runtime: { platform: "npm:@effect/platform@1.0.0" },
    };

    expect(isEffectPackage(resolveAlias(name, range, catalogs))).toBe(expected);
  });

  it.each(plainPackages)("$name does not depend on Effect", (manifest) => {
    const catalogs = { ...workspaces.catalogs, "": workspaces.catalog };

    const names = [
      manifest.dependencies,
      manifest.devDependencies,
      manifest.optionalDependencies,
      manifest.peerDependencies,
    ].flatMap((entries) =>
      Object.entries(entries).map(([name, range]) => resolveAlias(name, range, catalogs)),
    );

    expect(names.filter(isEffectPackage)).toStrictEqual([]);
  });
});
