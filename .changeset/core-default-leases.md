---
"@monque/core": major
---

Every claim is now a renewable lease of 5 minutes, so a job that runs longer than 30 minutes no longer starts a second time. After a crash, another instance runs the job within about 5 minutes. Upgrade from 1.15 or later; if your jobs run longer than 30 minutes, set `leaseDuration` on your 1.x schedulers first.
