---
"@monque/dashboard-express": major
---

`DashboardExpressRouterOptions` is now an interface, so TypeScript no longer accepts it where it expects a `Record<string, unknown>`. Spread the options into a new object there. The types `DashboardExpressApiBaseUrlResolver` and `DashboardExpressApiBaseUrlValue` are gone. Use `DashboardExpressRouterOptions["apiBaseUrl"]`.
