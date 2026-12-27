import { defineConfig } from "vite-plus";

const astroInputs = [{ auto: true }, "!**/.astro", "!**/.astro/**", "!src/content/docs/api*/**"];

export default defineConfig({
  run: {
    tasks: {
      dev: {
        command: "astro dev",
        cache: false,
        dependsOn: [
          {
            task: "build",
            from: ["dependencies", "devDependencies"],
          },
        ],
      },
      build: {
        command: "astro build",
        dependsOn: [{ task: "build", from: ["dependencies", "devDependencies"] }],
        cache: {
          env: ["DOCS_BASE"],
          input: [...astroInputs, "!dist", "!dist/**"],
          output: ["dist/**"],
        },
      },
      preview: {
        command: "astro preview",
        cache: false,
      },
      clean: {
        command: "rimraf dist .astro",
        cache: false,
      },
      "type-check": {
        command: "astro check",
        dependsOn: [{ task: "build", from: ["dependencies", "devDependencies"] }],
        cache: {
          input: astroInputs,
          output: [".astro/**"],
        },
      },
      "test:unit": {
        command: "vp test run",
        cache: { env: ["TZ"], output: [] },
      },
      "test:unit:incremental": {
        command: "vp test run --since-last-run",
        cache: false,
      },
    },
  },
  test: {
    name: "@monque/docs",
    include: ["tests/unit/**/*.test.ts"],
  },
});
