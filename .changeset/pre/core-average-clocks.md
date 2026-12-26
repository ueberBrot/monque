---
"@monque/core": patch
---

`avgTimeToCompletionMs` is never negative, also if the clocks of two servers differ. A negative average made the queue views of the Management API fail.
