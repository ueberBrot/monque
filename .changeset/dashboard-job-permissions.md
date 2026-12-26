---
"@monque/dashboard": patch
---

The page of a job keeps its actions if a refresh of the permissions fails. If the permissions cannot be loaded, the page shows the error with a Retry button, and the disabled actions say that the permissions have not loaded. Before, they said that the host application had not enabled them. If the host denies access to the permissions, the job is hidden, as on the Jobs page.
