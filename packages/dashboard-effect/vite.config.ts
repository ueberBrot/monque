import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: {
    tasks: {
      ...packageTasks("vp test run tests/unit"),
      "verify:consumer": {
        command: "vp test run --config tests/consumer/vite.config.ts",
        dependsOn: ["build"],
        cache: false,
      },
      "lint:effect": {
        command: "effect-tsgo tsrs --noEmit --project tsconfig.json",
        dependsOn: ["build"],
        cache: false,
      },
    },
  },
  pack: packagePack,
  test: {
    name: "@monque/dashboard-effect",
    include: ["tests/**/*.test.ts"],
  },
});
