---
"@monque/core": major
"@monque/dashboard-effect": major
"@monque/effect": major
"@monque/management": major
"@monque/management-effect": major
"@monque/management-express": major
"@monque/tsed": major
---

The `mongodb` peer range is now `^7.9.0`. Driver 6 has a [security problem with `mongodb+srv://` addresses](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c) and no fix for it. If you use Mongoose, upgrade it to 9.13 or later.
