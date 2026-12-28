---
"@monque/core": major
---

Constants, types and helpers that you do not need anymore are gone.

- `Job` is the only type of a stored job. It always has an `_id` and a `priority`. It replaces `PersistedJob` and `isPersistedJob()`.
- `JobStatus` is also the type of a status and replaces `JobStatusType`.
- Pass strings such as `"backward"`, `"createdAt"` and `"desc"` instead of the constants `CursorDirection`, `JobCursorSortField` and `JobCursorSortDirection`.
- Use `JobCursorSort["by"]` and `JobCursorSort["direction"]` instead of the types `JobCursorSortFieldType` and `JobCursorSortDirectionType`.
- Compare the status, for example `job.status === JobStatus.FAILED`, instead of calling `isPendingJob()`, `isProcessingJob()`, `isCompletedJob()`, `isFailedJob()` or `isCancelledJob()`.
- The scheduler applies the retry delays itself, so `calculateBackoff`, `calculateBackoffDelay`, `applyJitter`, `DEFAULT_BASE_INTERVAL`, `DEFAULT_MAX_BACKOFF_DELAY` and `DEFAULT_JITTER_FACTOR` are gone.
- `enqueue()` rejects invalid names and keys, so `validateJobName` and `validateUniqueKey` are gone.
