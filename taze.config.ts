import { builtinManifests, defineConfig } from "taze";
import type { CheckOptions } from "taze";

const packageJson = builtinManifests.find((manifest) => manifest.name === "package.json");

if (!packageJson) {
  throw new Error("Taze cannot load package.json files.");
}

export default defineConfig({
  recursive: true,
  // Bun refuses younger releases, see bunfig.toml.
  maturityPeriod: 3,
  packageMode: {
    // The oRPC 2 beta is newer than the registry's stable tag.
    "@orpc/*": "minor",
    "@types/node": "minor",
  },
  githubActions: false,
  nodeVersion: false,
  manifests: [
    {
      ...packageJson,
      async load(relative, options: CheckOptions, shouldUpdate) {
        const packages = await packageJson.load(relative, options, shouldUpdate);

        if (options.write !== true && options.interactive !== true) {
          return packages;
        }

        // Review published minimums separately from routine development updates.
        return packages.filter((pkg) => {
          if (pkg.type === "bun-workspace") {
            return pkg.name !== "bun-catalog:peers" && pkg.name !== "bun-catalog:runtime";
          }

          if (!pkg.private) {
            // Taze rebuilds each dependency block from this list when it writes.
            for (const dep of pkg.deps) {
              if (dep.source !== "devDependencies") {
                dep.update = false;
              }
            }
          }

          return true;
        });
      },
    },
  ],
});
