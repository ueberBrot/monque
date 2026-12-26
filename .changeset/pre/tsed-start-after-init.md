---
"@monque/tsed": major
---

Jobs start in the `$afterInit` hook, when the `$onInit` hooks of all providers are finished. If you call `injector().load()` yourself, without a Ts.ED platform, run `await $asyncEmit("$afterInit")` after it. Otherwise no job runs.
