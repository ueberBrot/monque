---
"@monque/dashboard": major
---

`getDashboardAssetMetadata()` returns all data that an adapter needs, and the package contains the Vite manifest.

- `getDashboardManifestPath` is gone. Join `getDashboardAssetDirectory()` with the `manifestPath` of the metadata.
- `DASHBOARD_RUNTIME_CONFIG_GLOBAL` and `DASHBOARD_RUNTIME_CONFIG_SCRIPT_ID` are gone. Read these names from the metadata.
- `DashboardRuntimeConfigSchema` is gone. Validate a configuration with `parseDashboardRuntimeConfig()`.
