import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, lazyPlugins } from "vite-plus";

import { dependencyBuilds, packagePack, packageTasks } from "../shared.config.ts";

const dashboardPackageDirectory = import.meta.dirname;

let dashboardClientBuild: Promise<void> | undefined;

const buildDashboardClient = async (): Promise<void> => {
  dashboardClientBuild ??= (async () => {
    const child = spawn("vp", ["build"], {
      cwd: dashboardPackageDirectory,
      // Pack can inherit a development environment; published assets must use production React.
      env: { ...process.env, NODE_ENV: "production" },
      stdio: "inherit",
    });

    const exit: unknown[] = await once(child, "exit");
    const [code, signal] = exit;

    if (code !== 0) {
      throw new Error(
        `Dashboard client build failed with code ${String(code)} and signal ${String(signal)}.`,
      );
    }
  })();
  await dashboardClientBuild;
};

const config = defineConfig({
  run: {
    tasks: {
      ...packageTasks(),
      dev: {
        command: "vp dev --port 3000",
        cache: false,
        dependsOn: dependencyBuilds,
      },
      preview: {
        command: "vp preview",
        cache: false,
      },
    },
  },
  test: {
    name: "@monque/dashboard",
    include: ["tests/unit/**/*.test.{ts,tsx}"],
    setupFiles: ["../core/tests/setup/property-seed.ts", "./tests/setup/browser.ts"],
  },
  pack: {
    ...packagePack,
    clean: false,
    hooks: {
      "build:done": async () => {
        await buildDashboardClient();
      },
    },
  },

  base: "./",
  resolve: {
    tsconfigPaths: true,
    alias: {
      "@monque/management/contract": fileURLToPath(
        new URL("../management/src/contract.ts", import.meta.url),
      ),
    },
  },
  build: {
    manifest: true,
    outDir: "dist/client",
    emptyOutDir: true,
  },
  plugins:
    lazyPlugins(() => [
      devtools({
        consolePiping: {
          enabled: true,
          levels: ["log", "warn", "error"],
        },
        enhancedLogs: {
          enabled: true,
        },
        eventBusConfig: {
          debug: false,
          enabled: true,
          port: 4206,
        },
        injectSource: {
          enabled: true,
          ignore: {
            files: [/\.test\.(?:ts|tsx)$/u],
          },
        },
        logging: true,
        removeDevtoolsOnBuild: true,
      }),
      tailwindcss(),
      tanstackRouter({ target: "react", autoCodeSplitting: true }),
      viteReact({ compiler: { target: "19" } }),
    ]) ?? [],
});

export default config;
