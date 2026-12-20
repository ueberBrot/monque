import { defineConfig } from "vite-plus";

const astroInputs = [
  { auto: true },
  "../../UPGRADE.md",
  "!**/.astro",
  "!**/.astro/**",
  "!src/content/docs/api*/**",
  "!src/content/docs/getting-started/upgrade.md",
];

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
      start: {
        command: "astro dev",
        cache: false,
      },
      build: {
        command: "astro build",
        dependsOn: [{ task: "build", from: ["dependencies", "devDependencies"] }],
        cache: {
          input: [...astroInputs, "!dist", "!dist/**"],
          output: ["dist/**"],
        },
      },
      preview: {
        command: "astro preview",
        cache: false,
      },
      astro: {
        command: "astro",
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
