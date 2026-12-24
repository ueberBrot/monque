---
"@monque/management": major
---

`isRunning()`, `getProcessingState()`, `pause()` and `resume()` of a scheduler facade can now return a promise. If you call them on a value of type `ManagementMonque`, await the result.
