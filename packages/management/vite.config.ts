import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";
import packageJson from "./package.json" with { type: "json" };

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

  resolve: { tsconfigPaths: true },
  test: {
    name: "@monque/management",
    include: ["tests/unit/**/*.test.ts"],
    setupFiles: ["../core/tests/setup/property-seed.ts"],
  },
});
