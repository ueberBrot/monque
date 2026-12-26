import { defineConfig } from "vite-plus";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { include: ["tests/unit/**/*.test.ts"] },
});
