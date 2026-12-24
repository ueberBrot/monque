import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { z } from "zod";

const dependencies = z.record(z.string(), z.string()).default({});

const manifestSchema = z.object({
  dependencies,
  name: z.string(),
  private: z.boolean().default(false),
  devDependencies: dependencies,
  optionalDependencies: dependencies,
  peerDependencies: dependencies,
});

const plainPackages = globSync("packages/*/package.json")
  .map((file) => manifestSchema.parse(JSON.parse(readFileSync(file, "utf-8"))))
  .filter((manifest) => !manifest.private && !manifest.name.endsWith("effect"));

describe("published packages without Effect in their name", () => {
  it.each(plainPackages)("$name does not depend on Effect", (manifest) => {
    const names = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    });

    expect(names.filter((name) => /^@?effect(?:\/|$)|[/-]effect$/u.test(name))).toStrictEqual([]);
  });
});
