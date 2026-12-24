---
"@monque/core": major
---

Every claim is now a renewable lease of 5 minutes, so a job that runs longer than 30 minutes no longer starts a second time. After a crash, another instance runs the job within about 5 minutes. Upgrade from 1.15 or later. Set `leaseDuration` on your 1.x schedulers first if jobs run longer than 30 minutes, and keep it above the longest time a handler blocks the event loop.
