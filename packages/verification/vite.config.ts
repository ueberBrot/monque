import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      test: { command: "vp test run", cache: false },
      "verify:consumer": {
        command: "vp test run --config vite.consumer.config.ts",
        dependsOn: [{ task: "build", from: ["dependencies", "devDependencies"] }],
        cache: false,
      },
      benchmark: {
        command: "bun benchmarks/run.mts",
        dependsOn: ["@monque/management#build"],
        cache: false,
      },
      "benchmark:footprint": {
        command: "node benchmarks/footprint.mts",
        dependsOn: ["@monque/management-express#build"],
        cache: false,
      },
      "benchmark:cpu": {
        command: "node benchmarks/cpu.mts",
        dependsOn: ["@monque/core#build"],
        cache: false,
      },
      "test:benchmark": {
        command: "vp test run --config benchmarks/vite.config.ts",
        dependsOn: ["@monque/management#build"],
        cache: false,
      },
    },
  },
  test: { name: "@monque/verification", include: ["tests/**/*.test.ts"] },
});
