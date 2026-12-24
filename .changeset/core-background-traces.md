---
"@monque/core": patch
---

Dispatching and recovering jobs start their own traces instead of joining the trace of the request that started the scheduler.
