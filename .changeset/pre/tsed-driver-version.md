---
"@monque/tsed": major
---

The application does not start if its `mongodb` package and the driver of Mongoose have different major versions. Before, it started, and calls such as `getJob()` and `cancelJob()` failed later. Install the major version that Mongoose uses.
