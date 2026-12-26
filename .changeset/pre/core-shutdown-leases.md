---
"@monque/core": minor
---

A job that still runs after `shutdownTimeout` keeps its lease until its handler ends. Before, its heartbeats stopped, so another scheduler could run the same job at the same time. If you use your own `clock`, its `setTimer` gets a third argument: with `{ keepAlive: false }`, the timer must not keep the process running.
