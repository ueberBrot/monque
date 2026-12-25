---
"@monque/core": major
---

A payload can have at most 16,711,680 bytes, also without `maxPayloadSize`, and the option does not accept more. Before, a job of almost 16 MB was stored, but MongoDB had no room for the fields of its claim. The job could never run, and it blocked the later jobs of its name.
