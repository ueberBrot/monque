import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run --config vite.unit.config.ts"),
      "test:integration": {
        command: "vp test run integration/",
        dependsOn: ["type-check"],
        cache: false,
      },
      "test:dev": {
        command: "TESTCONTAINERS_REUSE_ENABLE=true vp test",
        cache: false,
      },
    },
  },
  pack: {
    ...packagePack,
    entry: ["src/index.ts", "src/opentelemetry.ts"],
    unused: true,
  },

  resolve: {
    alias: {
      "@": fileURLToPath(new URL("src", import.meta.url)),
      "@tests": fileURLToPath(new URL("tests", import.meta.url)),
      "@test-utils": fileURLToPath(new URL("tests/setup", import.meta.url)),
    },
  },
  test: {
    name: "@monque/core",
    globals: true,
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Global setup for MongoDB Testcontainers (returns teardown function)
    globalSetup: ["./tests/setup/global-setup.ts"],
    setupFiles: ["./tests/setup/property-seed.ts", "./tests/setup/mongodb-cleanup.ts"],
    // Increase timeout for integration tests (container startup can be slow)
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
