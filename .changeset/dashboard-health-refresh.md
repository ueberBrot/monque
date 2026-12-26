---
"@monque/dashboard": patch
---

The Health page keeps the loaded data and the pause button if a refresh fails, and shows the error above them. Before, one failed refresh replaced the whole page with the error. If the host denies access, the page says so even if another request fails at the same time.
