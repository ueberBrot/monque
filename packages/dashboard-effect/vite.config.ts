import { defineConfig } from "vite-plus";

import { effectLint, packagePack, packageTasks } from "../shared.config.ts";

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
    },
  },
  pack: packagePack,
  test: {
    name: "@monque/dashboard-effect",
    include: ["tests/**/*.test.ts"],
  },
});
