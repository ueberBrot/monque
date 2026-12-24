---
"@monque/dashboard": major
---

`getDashboardManifestPath`, `DASHBOARD_RUNTIME_CONFIG_GLOBAL`, `DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID` and `DashboardRuntimeConfigSchema` are no longer exported. Read the manifest path and the runtime config names from `getDashboardAssetMetadata()`, and validate a runtime config with `parseDashboardRuntimeConfig()`.
