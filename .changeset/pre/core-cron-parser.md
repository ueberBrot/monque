---
"@monque/core": minor
---

Update `cron-parser` to 5.12, which corrects dates at a clock change around midnight. In spring, a recurring job no longer skips a day. In autumn, a job in the repeated hour after midnight runs at the first occurrence, as at any other hour.
