---
"@monque/dashboard": patch
---

Fix problems with keyboards and screen readers.

- `/` no longer opens the command menu on German and French keyboards. Use `?`, or `K` with Ctrl or Cmd.
- If you close the command menu, the focus returns to the element that you were on.
- Screen readers announce the selected date and time of a date field.
- Loading placeholders stand still if the user prefers reduced motion.
