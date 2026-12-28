---
"@monque/dashboard": patch
---

Pages keep their data and buttons if a refresh fails, and show the error above them. Before, one failed refresh replaced a Queue Views page or the Health page with the error.

- If the host denies access, the Dashboard hides and forgets the loaded data. Before, the data appeared again if the next refresh failed for another reason.
- The page of a job keeps its actions if a refresh of the permissions fails. If the permissions never loaded, it shows the error with a Retry button.
- If the Dashboard cannot start, the browser console shows the cause.
