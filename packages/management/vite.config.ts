import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";
import { z } from "zod";

import { packagePack, packageTasks } from "../shared.config.ts";

const packageJson = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf-8")));

export default defineConfig({
  run: { tasks: packageTasks() },
  pack: {
    ...packagePack,
    entry: ["src/index.ts", "src/contract.ts"],
    define: {
      __MONQUE_MANAGEMENT_PACKAGE_VERSION__: JSON.stringify(packageJson.version),
    },
    unused: {
      enabled: true,
      ignore: ["@monque/core"],
    },
  },

  resolve: {
    alias: {
      "@monque/management/contract": fileURLToPath(new URL("src/contract.ts", import.meta.url)),
      "@": fileURLToPath(new URL("src", import.meta.url)),
      "@tests": fileURLToPath(new URL("tests", import.meta.url)),
    },
  },
  test: {
    name: "@monque/management",
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    setupFiles: ["../core/tests/setup/property-seed.ts"],
    testTimeout: 5000,
    hookTimeout: 10_000,
  },
});
