---
"@monque/dashboard": major
---

`getDashboardManifestPath`, `DASHBOARD_RUNTIME_CONFIG_GLOBAL`, `DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID` and `DashboardRuntimeConfigSchema` are no longer exported. Join `getDashboardAssetDirectory()` with the `manifestPath` of `getDashboardAssetMetadata()` to find the manifest, read the runtime config names from the same metadata, and validate a runtime config with `parseDashboardRuntimeConfig()`.
