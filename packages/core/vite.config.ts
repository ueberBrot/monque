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

  resolve: { tsconfigPaths: true },
  test: {
    name: "@monque/core",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["./tests/setup/global-setup.ts"],
    setupFiles: ["./tests/setup/property-seed.ts", "./tests/setup/mongodb-cleanup.ts"],
    // Integration tests wait up to 30 seconds for a condition.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
