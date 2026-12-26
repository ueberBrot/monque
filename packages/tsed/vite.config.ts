import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run --config vite.unit.config.ts"),
      "test:integration": {
        command: "vp test run tests/integration",
        dependsOn: ["type-check"],
        cache: false,
      },
    },
  },
  pack: {
    ...packagePack,
    unused: {
      enabled: true,
      ignore: ["@tsed/mongoose"],
    },
  },

  resolve: {
    alias: {
      "@": fileURLToPath(new URL("src", import.meta.url)),
      "@tests": fileURLToPath(new URL("tests", import.meta.url)),
    },
  },
  test: {
    name: "@monque/tsed",
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["./tests/integration/helpers/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
