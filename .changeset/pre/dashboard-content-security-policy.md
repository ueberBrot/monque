---
"@monque/dashboard": major
---

The Docker image sends `Content-Security-Policy: frame-ancestors 'self'`, so other websites can no longer show the Dashboard in a frame. If you serve the Dashboard with your own adapter, send the result of the new function `getDashboardContentSecurityPolicy()` as this header.
