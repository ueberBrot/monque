import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    name: "@monque/dashboard-effect-consumer",
    include: ["tests/consumer/verify.test.mts"],
  },
});
