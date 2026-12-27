---
"@monque/core": major
"@monque/tsed": major
---

`listJobs()` replaces `getJobs()` and `GetJobsFilter`. It returns pages with a cursor instead of `skip`. It sorts by ID unless you pass `sort`, and a page has 50 jobs by default. If the filter has a definition, TypeScript knows the payload of the jobs.

- A filter with an unknown key, or a filter that is not a plain object, now throws an `InvalidJobQueryError`. Before, the unknown key was ignored, so the filter could match every job. An unknown option, sort or `direction` throws the same error. Before, an application that passed on a sort from a request could reveal the order of payload values.
- Bulk methods also throw it for a key without a value, such as `{ name: undefined }`.
- `cancelJobs()`, `retryJobs()`, `deleteJobs()` and `listJobs()` with a `name` select only jobs with exactly this name, also in a collection that ignores case.
- 1.x and 2.0 can reject each other's cursors with an `InvalidCursorError`. In that case, load the first page again.
- You can pass on the `cursor` of any page. An empty page has the cursor `null`, and the next call then starts at the first page, or at the last page if it reads backward.
- Jobs without a valid date no longer stop a listing or disappear from it.
