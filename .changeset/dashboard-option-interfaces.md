---
"@monque/dashboard": major
"@monque/dashboard-express": major
---

`DashboardAssetMetadata` and `DashboardExpressRouterOptions` are now interfaces, so TypeScript no longer accepts them where it expects a `Record<string, unknown>`. Spread the value into a new object there, for example `{ ...options }`.
