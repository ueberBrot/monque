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
    },
  },
});
