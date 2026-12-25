---
"@monque/core": minor
---

Jobs start sooner, and each slot runs more of them. The scheduler no longer collects jobs for 100 to 200 milliseconds before it claims them, it claims jobs for all free slots at the same time, and one update can claim many jobs. Workers that share `instanceConcurrency` divide its free slots, and a claimed job runs with the worker that is registered when it starts.
