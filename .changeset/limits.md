---
"@monque/core": major
---

The scheduler now rejects values that MongoDB cannot process.

- `new Monque(db)` throws a `MonqueError` if the write concern of the database is `w: 0`. Workers never ran jobs with it. This also applies to processes that only enqueue jobs. Pass the database with another write concern.
- A payload can have at most 16,711,680 bytes, and `maxPayloadSize` does not accept more. Before, MongoDB had no room for the claim of a larger job, so the job never ran and blocked the later jobs of its name.
- `failReason` keeps the first 10,000 characters of an error message. Before, MongoDB could reject the document of a job with a very long message, and the job ran again without end. The event `job:fail` still has the complete error.
