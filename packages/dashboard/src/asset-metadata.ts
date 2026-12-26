import path from "node:path";

const DASHBOARD_RUNTIME_CONFIG_GLOBAL = "__MONQUE_DASHBOARD_CONFIG__";
const DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID = "monque-dashboard-runtime-config";

const dashboardAssetMetadata = {
  assetDirectory: "client",
  htmlEntrypoint: "index.html",
  manifestPath: ".vite/manifest.json",
  runtimeConfigGlobal: DASHBOARD_RUNTIME_CONFIG_GLOBAL,
  runtimeConfigScriptId: DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID,
} as const;

type DashboardAssetMetadata = typeof dashboardAssetMetadata;

const dashboardPackageDistDirectory = import.meta.dirname;
const getDashboardAssetMetadata = (): DashboardAssetMetadata => dashboardAssetMetadata;

const getDashboardAssetDirectory = (): string =>
  path.join(dashboardPackageDistDirectory, dashboardAssetMetadata.assetDirectory);

const getDashboardHtmlEntrypointPath = (): string =>
  path.join(getDashboardAssetDirectory(), dashboardAssetMetadata.htmlEntrypoint);

export {
  DASHBOARD_RUNTIME_CONFIG_GLOBAL,
  DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID,
  type DashboardAssetMetadata,
  getDashboardAssetDirectory,
  getDashboardAssetMetadata,
  getDashboardHtmlEntrypointPath,
};
