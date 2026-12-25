---
"@monque/dashboard-effect": major
"@monque/dashboard-express": major
---

Other websites can no longer show the Dashboard in a frame, where they could trick a user into clicking its buttons. The HTML now has the header `Content-Security-Policy: frame-ancestors 'self'`. If you embed the Dashboard, add the origin of the other website to the new option `frameAncestors`.
