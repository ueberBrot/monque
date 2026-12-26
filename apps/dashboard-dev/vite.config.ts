import { fileURLToPath } from "node:url";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins, loadConfigFromFile, loadEnv } from "vite-plus";

import { dependencyBuilds, packageTasks } from "../../packages/shared.config.ts";
import { readDashboardDevServerEnvironment } from "./src/environment.js";

const config = defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "MONQUE_DASHBOARD_");
  const { environment, liveApiBaseUrl } = readDashboardDevServerEnvironment(env);

  return {
    run: {
      tasks: {
        ...packageTasks(),
        dev: {
          command: "vp dev",
          cache: false,
          dependsOn: dependencyBuilds,
        },
        "dev:db": {
          command: "MONQUE_DASHBOARD_DEV_MODE=db vp dev",
          cache: false,
          dependsOn: dependencyBuilds,
        },
        build: {
          command: "vp build",
          dependsOn: dependencyBuilds,
          cache: {
            env: ["NODE_ENV", "MONQUE_DASHBOARD_*"],
            output: ["dist/**"],
          },
        },
        preview: {
          command: "vp preview",
          cache: false,
        },
        "test:e2e": {
          command: "playwright test",
          dependsOn: ["@monque/dashboard-express#build", "@monque/management-express#build"],
          cache: false,
        },
        "start:effect": {
          command: "bun ../../examples/effect-host/src/main.ts",
          dependsOn: ["@monque/dashboard-effect#build", "@monque/management-effect#build"],
          cache: false,
        },
      },
    },
    test: {
      environment: "node",
      include: ["tests/unit/**/*.test.{ts,tsx}"],
      setupFiles: ["../../packages/dashboard/tests/setup/browser.ts"],
    },

    define: {
      "import.meta.env.MONQUE_DASHBOARD_DEV_CONFIG": JSON.stringify(environment),
    },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("../../packages/dashboard/src", import.meta.url)),
        "@dashboard-dev": fileURLToPath(new URL("src", import.meta.url)),
        "@monque/management/contract": fileURLToPath(
          new URL("../../packages/management/src/contract.ts", import.meta.url),
        ),
      },
    },
    build: {
      outDir: "dist",
      emptyOutDir: true,
    },
    server:
      environment.mode === "live" && liveApiBaseUrl !== undefined
        ? {
            port: 3400,
            proxy: {
              "/api": {
                changeOrigin: true,
                target: liveApiBaseUrl,
                rewrite: (path) => path.replace(/^\/api(?=\/rpc(?:\/|$))/u, ""),
              },
            },
          }
        : { port: 3400 },
    plugins:
      lazyPlugins(async () => {
        if (process.env["VITEST"] !== undefined && process.env["VITEST"].length > 0) {
          return [viteReact()];
        }

        // Defer workspace runtime imports until builds have produced their entrypoints.
        const loaded = await loadConfigFromFile(
          { command: "serve", mode },
          fileURLToPath(new URL("vite.plugins.config.ts", import.meta.url)),
        );

        if (!loaded) {
          throw new Error("Could not load dashboard development plugins");
        }

        return loaded.config.plugins ?? [];
      }) ?? [],
  };
});

export default config;
