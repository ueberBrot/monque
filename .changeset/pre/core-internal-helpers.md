---
"@monque/core": major
---

Remove the exports `applyJitter`, `calculateBackoff`, `calculateBackoffDelay`, `DEFAULT_BASE_INTERVAL`, `DEFAULT_MAX_BACKOFF_DELAY`, `DEFAULT_JITTER_FACTOR`, `validateJobName` and `validateUniqueKey`. Monque applies backoff itself, and `enqueue()` rejects invalid names and keys.
