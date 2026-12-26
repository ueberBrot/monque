import { defineConfig } from "vite-plus";

import { packagePack, packageTasks } from "../shared.config.ts";

export default defineConfig({
  run: { tasks: packageTasks() },
  pack: {
    ...packagePack,
    unused: {
      enabled: true,
      ignore: ["@monque/core", "mongodb"],
    },
  },

  resolve: { tsconfigPaths: true },
  test: {
    name: "@monque/management-express",
    include: ["tests/unit/**/*.test.ts"],
  },
});
