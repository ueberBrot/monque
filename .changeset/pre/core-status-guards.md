---
"@monque/core": major
---

Remove `isPendingJob`, `isProcessingJob`, `isCompletedJob`, `isFailedJob` and `isCancelledJob`. Compare the status instead, for example `job.status === JobStatus.FAILED`.
