# monque

## What this codebase does

Monque is a set of npm libraries that schedule background jobs in MongoDB, written in TypeScript.
`packages/core` stores and runs jobs. `packages/management` puts an HTTP API and an RPC API (oRPC) in front
of a scheduler, and `packages/dashboard` is the browser interface for it. `packages/tsed`,
`packages/effect` and the `*-express` and `*-effect` packages connect them to frameworks. Backend developers
install the packages in their own application. `apps/dashboard-dev` is a Docker image for demos and tests.

## Auth shape

- The host application authenticates requests. The libraries never do, and the docs say so.
- `createManagementActionPolicy` checks `readOnly` and calls the `authorize` hook of the host before every
  read and action, except `health`. An action on one job passes the job to the hook.
- `isTrustedMutationRequest` compares `Origin` and `Sec-Fetch-Site` with the request URL and `trustedOrigins`.
  It covers every request that is not `GET`, `HEAD` or `OPTIONS`, and so all RPC calls.
- `createLimitedRequest` limits the request body.
- `serializePayload` and `serializePayloadByJobName` remove secrets from payloads before a response.

## Threat model

1. A signed-in operator with few rights, or a website that the operator visits, gets around `authorize`,
   `readOnly`, the origin check or payload redaction, and then changes, deletes or reads jobs.
2. A person who controls a value in a job name, payload, unique key, cursor or filter injects a MongoDB
   operator, changes jobs that the filter did not name, or runs a script in the Dashboard.
3. A job is lost, runs twice at the same time or stops the scheduler because of input or timing.
4. A pull request or a dependency takes over the release workflow, which publishes to npm and GHCR.

The host, its handlers, its MongoDB and its options are trusted. Values that a host passes on from its users,
such as names, payloads, filters and IDs, are not.

## Project-specific patterns to flag

- An operation in `packages/management/src/operations` that reads or changes jobs before `requireAction`, or
  that authorizes one job and then changes another, for example because the job changed in between.
- A write to a processing job whose filter does not contain the `claimId`.
- A bulk selector or cursor that becomes an empty filter and so selects every job.
- An error, log or telemetry attribute that contains a payload, a redacted value or a connection string.
- A difference between the Express and the Effect adapter in origin, body limit, `readOnly` or base path.

## Known false positives

- Missing authentication in the libraries. The host adds it, see `apps/docs/src/content/docs/management`.
- `apps/dashboard-dev` runs without authentication on purpose, for local demos.
- `examples`, `packages/verification`, `tests` folders and `packages/*/benchmarks` do not ship.
- `core` runs `deleteJobs({})` on every job on purpose. The Management API rejects an empty selector.
- Fixed credentials and URLs in `compose` files and test setups are for local containers.
