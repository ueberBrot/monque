import tailwindcss from "@tailwindcss/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite-plus";
import type { ViteDevServer } from "vite-plus";

import { readDashboardDevServerEnvironment } from "./src/environment.js";
import { createLocalDbManagementServer } from "./src/local-db/management-server.js";
import { createManagementMiddleware, MANAGEMENT_MOUNT_PATH } from "./src/management-middleware.js";
import { createMockManagementHandler } from "./src/mock/management-server.js";
import { isDashboardDevScenarioId } from "./src/mock/scenario-catalog.js";

const startLocalDbServer = async (
  server: ViteDevServer,
  localServer: ReturnType<typeof createLocalDbManagementServer>,
) => {
  try {
    await localServer.start();
  } catch (error) {
    server.config.logger.error(error instanceof Error ? error.message : String(error));
  }
};

export default defineConfig(({ mode }) => {
  const { environment, mongoUri, databaseName } = readDashboardDevServerEnvironment(
    loadEnv(mode, process.cwd(), "MONQUE_DASHBOARD_"),
  );

  const devMode = environment.mode;

  const mockHandler = createMockManagementHandler();
  let localDbServer: ReturnType<typeof createLocalDbManagementServer> | undefined;

  return {
    plugins: [
      tailwindcss(),
      viteReact({ compiler: { target: "19" } }),
      {
        name: "monque-dashboard-dev-mock-api",
        configureServer(server: ViteDevServer) {
          if (devMode !== "mock") {
            return;
          }

          const middleware = createManagementMiddleware(async (request) => {
            const scenarioHeader = request.headers.get("x-monque-dev-scenario");

            const scenarioId = isDashboardDevScenarioId(scenarioHeader)
              ? scenarioHeader
              : environment.scenarioId;

            const result = await mockHandler.handle(request, { context: { scenarioId } });

            return result.matched ? result.response : undefined;
          });

          server.middlewares.use(MANAGEMENT_MOUNT_PATH, (request, response, next) => {
            void middleware(request, response, next);
          });
        },
      },
      {
        name: "monque-dashboard-dev-local-db-api",
        configureServer(server: ViteDevServer) {
          if (devMode !== "db") {
            return;
          }

          localDbServer = createLocalDbManagementServer({
            mongoUri,
            databaseName,
          });

          const { middleware } = localDbServer;
          server.middlewares.use(MANAGEMENT_MOUNT_PATH, (request, response, next) => {
            void middleware(request, response, next);
          });
          void startLocalDbServer(server, localDbServer);
        },
        async closeBundle() {
          await localDbServer?.close();
        },
      },
    ],
  };
});
