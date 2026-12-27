---
"@monque/core": major
---

`JobStatus` is now also the type of a status and replaces `JobStatusType`. Remove the constants `CursorDirection`, `JobCursorSortField` and `JobCursorSortDirection` and their types. Pass strings such as `"backward"`, `"createdAt"` and `"desc"`.
