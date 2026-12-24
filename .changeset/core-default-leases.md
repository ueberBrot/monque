---
"@monque/core": major
---

Every claim is now a lease of 5 minutes that heartbeats renew, so a healthy job can run longer than 30 minutes without starting a second time, and a job of a crashed instance runs again within about 5 minutes. Upgrade from 1.15 or later, and set `leaseDuration` on your 1.x schedulers first if jobs run longer than 30 minutes or you set a longer `lockTimeout`.
