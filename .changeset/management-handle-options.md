---
"@monque/management": patch
---

The handlers of `createManagementSurface()` read a `prefix` that a class instance has as a getter. Before, no request matched with it.
