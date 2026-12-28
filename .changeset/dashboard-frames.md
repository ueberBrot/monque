---
"@monque/dashboard": major
"@monque/dashboard-effect": major
"@monque/dashboard-express": major
---

Other websites can no longer show the Dashboard in a frame, where they could trick a user into clicking its buttons. The HTML has the header `Content-Security-Policy: frame-ancestors 'self'`.

- If one of your websites shows the Dashboard in a frame, add its origin to the new option `frameAncestors` of the adapter.
- The Docker image sends the header too. It has no such option, so replace the header in your reverse proxy.
- If you serve the Dashboard with your own adapter, send the result of `getDashboardContentSecurityPolicy()` as this header.
