---
"@monque/dashboard": patch
---

Fix the display of jobs, dates and counts.

- The page of a job shows and copies payloads that contain a `Date`, `BigInt`, `Map` or `Set`.
- If you do not change a time in the reschedule dialog or a date filter, it stays exact. Before, a job could move one hour earlier at the end of summer time.
- Pages open if the address has a parameter that the Dashboard does not know, such as `utm_source`. An invalid value falls back to its default.
- "Select all jobs on this page" checks every selected row, also after a refresh.
- The list of available actions on the Health page includes pause and resume.
- Texts are shorter and correct for one job. "Failure limit" is now "Attempt limit".
