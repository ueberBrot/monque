import { defineConfig } from "vite-plus";

import { effectLint, integrationTest, packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run tests/unit"),
      "lint:effect": effectLint,
      "test:integration": integrationTest,
    },
  },
  pack: packagePack,

  resolve: { tsconfigPaths: true },
  test: {
    name: "@monque/effect",
    include: ["tests/{unit,integration}/**/*.test.ts"],
    testTimeout: 10_000,
    hookTimeout: 120_000,
    restoreMocks: true,
  },
});
