---
"@monque/core": major
---

Cursors have one format now, so 1.x and 2.0 can reject each other's cursors with `InvalidCursorError`. Start again from the first page after the upgrade, and also while both versions run side by side.
