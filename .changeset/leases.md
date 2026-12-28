---
"@monque/core": major
---

Every running job now has a lease of 5 minutes that the scheduler renews. A job can run longer than 30 minutes without a second start. The job of a crashed instance runs again after about 5 minutes instead of 30.

- Upgrade to 1.22 first. When no process runs a version below 1.18 anymore, start 1.22 once more. It adds a priority to old jobs. 2.0 no longer does this, so jobs without a priority run after all others.
- Do you have jobs that run longer than 30 minutes, or a longer `lockTimeout`? Then set `leaseDuration: 300_000` on every 1.x scheduler that has no `leaseDuration`, and remove `heartbeatInterval`. Wait until the jobs that started before this change are finished. Otherwise 2.0 can start them a second time.
- If your handlers block the event loop for more than 5 minutes, use a longer `leaseDuration`.
- A job that still runs after `shutdownTimeout` keeps its lease until its handler ends. Before, another scheduler could run the same job at the same time.
- The result of a job counts even if its lease expired, as long as no scheduler recovered the job.
- If handlers block the event loop for longer than the lease, a single scheduler no longer runs their jobs twice.
