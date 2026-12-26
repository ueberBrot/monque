---
"@monque/core": patch
---

The stack of a `NonRetryableError`, or of your own class that extends a Monque error, starts at the line that creates the error. Before, it started in a constructor.
