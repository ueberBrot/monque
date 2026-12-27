---
"@monque/core": major
---

Every running job now has a lease of 5 minutes that the scheduler renews. A job can run longer than 30 minutes without a second start. The job of a crashed instance runs again after about 5 minutes instead of 30.

- Upgrade from 1.22, and start it once before you upgrade. It adds a priority to jobs that were created before 1.18. 2.0 no longer does this, so these jobs run after all others.
- If a job runs longer than 30 minutes, or if you set a longer `lockTimeout`, set `leaseDuration` on your 1.x schedulers first.
- A job that still runs after `shutdownTimeout` keeps its lease until its handler ends. Before, another scheduler could run the same job at the same time.
- The result of a job counts even if its lease expired, as long as no scheduler recovered the job.
- If handlers block the event loop for longer than the lease, a single scheduler no longer runs their jobs twice.
