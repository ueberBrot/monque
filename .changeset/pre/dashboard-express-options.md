---
"@monque/dashboard-express": major
---

You can mount the Dashboard and the Management API at the same path. `apiBaseUrl` is optional and defaults to the path of the Dashboard, so `createDashboardExpressRouter()` needs no options.

- `apiBaseUrl` can be a method that uses `this`. Before, each page request failed with status `500`.
- `DashboardExpressRouterOptions` is an interface. If you pass it to a parameter of type `Record<string, unknown>`, spread it first: `{ ...options }`.
- `DashboardExpressApiBaseUrlResolver` and `DashboardExpressApiBaseUrlValue` are gone. Use `DashboardExpressRouterOptions["apiBaseUrl"]`.
