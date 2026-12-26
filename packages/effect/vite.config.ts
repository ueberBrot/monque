import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run tests/unit"),
      "lint:effect": {
        command: "effect-tsgo tsrs --noEmit --project tsconfig.json",
        dependsOn: ["build"],
        cache: false,
      },
      "test:integration": {
        command: "vp test run tests/integration",
        dependsOn: ["type-check"],
        cache: false,
      },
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
