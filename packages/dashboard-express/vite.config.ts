import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: { tasks: packageTasks() },
  pack: packagePack,

  resolve: { tsconfigPaths: true },
  test: {
    name: "@monque/dashboard-express",
    include: ["tests/unit/**/*.test.ts"],
  },
});
