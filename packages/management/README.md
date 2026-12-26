# @monque/management

This package puts an HTTP API and an RPC API in front of a Monque scheduler. Clients can read jobs and
queue counts, run job actions and pause processing. The package also contains the OpenAPI document,
the Zod schemas and the route contract for oRPC clients.

The handlers use the Fetch API types `Request` and `Response`. If you use Express, install
[@monque/management-express](../management-express). If you use Effect, install
[@monque/management-effect](../management-effect). To add the browser interface, use
[@monque/dashboard-express](../dashboard-express) or [@monque/dashboard-effect](../dashboard-effect).

## Installation

```bash
bun add @monque/management @monque/core mongodb@7
```

Install the [same version](#compatibility) of every Monque package.

## Usage

```typescript
import { Monque } from "@monque/core";
import { createManagementSurface } from "@monque/management";
import { MongoClient } from "mongodb";

const client = await MongoClient.connect("mongodb://localhost:27017");
const monque = new Monque(client.db("monque"));
await monque.initialize();

const management = createManagementSurface<{ role: string }>({
  monque,
  authorize: ({ action, context }) => action === "read" || context.role === "operator",
});

export async function handleRequest(request: Request, session: { role: string }) {
  const { matched, response } = await management.openApiHandler.handle(request, {
    context: { managementContext: session },
  });

  return matched ? response : new Response("Not found", { status: 404 });
}
```

The API does not authenticate requests. Authenticate each request before you call `handle()`, and pass
the identity as `managementContext`. The hooks receive it as `context`.

| Option                      | Effect                                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| `authorize`                 | Runs before every read and action, except the health check. If it returns `false`, clients get `403`. |
| `readOnly`                  | If `true`, every action returns `403`. Reads still work.                                              |
| `serializePayload`          | Changes the payload of each returned job, for example to remove secrets.                              |
| `serializePayloadByJobName` | The same for single job names. It takes precedence over `serializePayload`.                           |
| `serializeText`             | Changes `failureReason` and `uniqueKey` of each returned job. They can repeat payload values.         |
| `trustedOrigins`            | Other origins from which a browser can send requests.                                                 |
| `allowedHosts`              | Host names of the API. A request to another host gets `403`. The default allows every host.           |
| `maxBodySize`               | Largest request body in bytes. The default is 65,536.                                                 |
| `parallelCapabilityChecks`  | If `true`, the capabilities endpoint calls `authorize` for all actions at once.                       |

The [Management API guide](https://ueberBrot.github.io/monque/management/surface/) has examples for each
option.

## HTTP endpoints

All paths start with `/api/v1`.

| Method   | Path                            | Operation            |
| -------- | ------------------------------- | -------------------- |
| `GET`    | `/health`                       | `getSchedulerHealth` |
| `GET`    | `/capabilities`                 | `getCapabilities`    |
| `GET`    | `/processing`                   | `getProcessingState` |
| `POST`   | `/processing/actions/pause`     | `pauseProcessing`    |
| `POST`   | `/processing/actions/resume`    | `resumeProcessing`   |
| `GET`    | `/queue-views`                  | `listQueueViews`     |
| `GET`    | `/jobs`                         | `listJobs`           |
| `GET`    | `/jobs/stats`                   | `getJobStats`        |
| `GET`    | `/jobs/{id}`                    | `getJob`             |
| `POST`   | `/jobs/{id}/actions/cancel`     | `cancelJob`          |
| `POST`   | `/jobs/{id}/actions/retry`      | `retryJob`           |
| `POST`   | `/jobs/{id}/actions/reschedule` | `rescheduleJob`      |
| `POST`   | `/jobs/{id}/actions/priority`   | `setJobPriority`     |
| `DELETE` | `/jobs/{id}`                    | `deleteJob`          |
| `POST`   | `/jobs/actions/cancel`          | `cancelJobs`         |
| `POST`   | `/jobs/actions/retry`           | `retryJobs`          |
| `POST`   | `/jobs/actions/delete`          | `deleteJobs`         |
| `POST`   | `/jobs/actions/selected`        | `selectedJobActions` |

`/capabilities`, `/processing`, `/queue-views` and `/jobs/stats` accept a job name as `?name=`.

Dates are ISO strings. Errors have the body `{ "error": "Message" }`. An action that the scheduler does
not have returns `403`.

`GET /jobs?view=summary` returns jobs with `payload: null`. If the scheduler supports it, MongoDB does not
read the payloads.

### Change selected jobs

Send up to 100 job IDs to `/jobs/actions/selected`:

```json
{ "action": "priority", "ids": ["665f1c0e8f1b2a0012345678"], "priority": 10 }
```

`action` is `cancel`, `retry`, `delete`, `reschedule` or `priority`. `reschedule` needs `nextRunAt` as an
ISO string.

The API calls `authorize` once for the whole request with `ids`, and once for each job with `job`, or without
it if the job does not exist. The
response is `{ count, errors }`. If one job fails, the changes to the other jobs stay.

### Pause and resume

Read `/processing` first. Then send its `instanceId` to the pause or resume endpoint:

```json
{ "instanceId": "the-id-from-the-response", "name": "send-email" }
```

Without `name`, the action applies to all workers of this Scheduler Instance. Active jobs continue, and
other instances do not change. If the request reaches another instance, the API returns `409`. If you run
more than one instance, route these requests to one instance.

A pause ends when the process exits.

## RPC

The Dashboard and other oRPC clients use `rpcHandler`. Give it the path of the mount as `prefix`:

```ts
await management.rpcHandler.handle(request, {
  prefix: "/ops/rpc",
  context: { managementContext: session },
});
```

Both handlers use the same options. RPC sends reads as POST requests too, so the origin check applies to
them. RPC errors use the oRPC error format.

A client can import the contract without server code:

```ts
import type { ManagementContract } from "@monque/management/contract";
```

oRPC 2 is still in beta. Exports that use its types, for example `createManagementSurface` and
`managementContract`, can change in a minor release.

## OpenAPI

`generateManagementOpenApiDocument()` returns the OpenAPI 3.1 document. It contains every endpoint, also
those that your scheduler does not support.

## Compatibility

All `@monque/*` packages have one version. Upgrade them together.

Use the MongoDB driver in the `^6.22.0` or `^7.8.0` range. The Effect packages need Effect 4.2.1 or a later
4.2.x release.
