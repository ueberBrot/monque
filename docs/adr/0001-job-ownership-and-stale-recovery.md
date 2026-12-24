# ADR-0001: Job Ownership And Stale Recovery

Use atomic database claims with a unique execution token so only the current owner
can mutate a Job, even when a Scheduler Instance identifier is reused. Every claim is
a lease that heartbeats renew, and MongoDB's clock decides when it expires. Every
Scheduler Instance recovers expired leases.

The lease lasts 5 minutes by default. A handler that blocks the event loop also blocks
its own renewal, so a much shorter lease would start such a Job twice.

Schedulers before 1.15 ignore leases and must not share a collection with 2.0. Claims
without a lease, written by later 1.x schedulers, expire after 30 minutes.
