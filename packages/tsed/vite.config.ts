import { defineConfig } from "vite-plus";

import { integrationTest, packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run --config vite.unit.config.ts"),
      "test:integration": integrationTest,
    },
  },
  pack: {
    ...packagePack,
    unused: {
      enabled: true,
      ignore: ["@tsed/mongoose"],
    },
  },

  resolve: { tsconfigPaths: true },
  test: {
    name: "@monque/tsed",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["../core/tests/setup/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
