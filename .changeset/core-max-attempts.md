---
"@monque/core": major
"@monque/tsed": major
---

`maxRetries` is now `maxAttempts`, because it always counted the first attempt too. Keep your value, but replace `0` with `1`. 2.0 ignores the old name.
