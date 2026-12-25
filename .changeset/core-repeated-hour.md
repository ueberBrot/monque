---
"@monque/core": patch
---

A daily job runs only once on the day of the clock change in autumn. Before, a job at 2:30 in Berlin ran again at the second 2:30, if its first run ended after the clock change. The same applies to a job such as `*/5 0-22 * * *`. Only a job that runs in all 24 hours also runs in the repeated hour.
