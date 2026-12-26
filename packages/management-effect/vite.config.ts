import { defineConfig } from "vite-plus";

import { effectLint, integrationTest, packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run tests/unit"),
      "verify:consumer": {
        command: "vp test run --config tests/consumer/vite.config.ts",
        dependsOn: ["build"],
        cache: false,
      },
      "lint:effect": effectLint,
      "test:integration": integrationTest,
    },
  },
  pack: {
    ...packagePack,
    unused: {
      enabled: true,
      ignore: ["@monque/core", "mongodb"],
    },
  },
  test: {
    name: "@monque/management-effect",
    include: ["tests/{unit,integration}/**/*.test.ts"],
    testTimeout: 10_000,
    hookTimeout: 120_000,
  },
});
