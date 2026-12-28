---
"@monque/management": minor
"@monque/management-effect": minor
"@monque/management-express": minor
---

The Management API checks more requests and can hide more data.

- Set the new option `allowedHosts` to reject requests to other host names with `403`. Without it, a website can reach an API without authentication on `localhost` or in an internal network from the browser of a visitor (DNS rebinding).
- Set the new option `serializeText` to change or remove `failureReason` and `uniqueKey` before the API returns a job. Use it if you hide payloads, because these texts can repeat a value of the payload.
- If `authorize` denies `read`, the result of an action contains no payload, failure reason or unique key.
- An action on a missing job calls `authorize` without `job` before the API answers `404`. Before, a user without the permission learned that the job does not exist.
- The API throws a `TypeError` at the start if `authorize`, `readOnly`, `allowedHosts` or a serializer option is `null`. Before, `authorize: null` allowed every action in `@monque/management-effect`.
- `trustedOrigins` throws a `TypeError` for an origin with a wildcard, such as `https://*.example.com`, because it never matched a request. List each subdomain instead.
- The Express router and the Effect handler answer a request with an invalid `Host` header with `400`.
