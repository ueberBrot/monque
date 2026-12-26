---
"@monque/tsed": major
---

Job methods receive `{ signal }` as a second argument, so they can end long work when the application shuts down. If a job method already has an optional second parameter, remove it.
