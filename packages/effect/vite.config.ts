import { fileURLToPath } from "node:url";
import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run tests/unit"),
      "lint:effect": { command: "effect-tsgo tsrs --noEmit --project tsconfig.json", cache: false },
      "test:integration": {
        command: "vp test run tests/integration",
        dependsOn: ["type-check"],
        cache: false,
      },
    },
  },
  pack: packagePack,

  resolve: {
    alias: {
      "@": fileURLToPath(new URL("src", import.meta.url)),
      "@tests": fileURLToPath(new URL("tests", import.meta.url)),
    },
  },
  test: {
    name: "@monque/effect",
    environment: "node",
    include: ["tests/{unit,integration}/**/*.test.ts"],
    testTimeout: 10_000,
    hookTimeout: 120_000,
  },
});
