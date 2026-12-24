# Effect host example

This application runs a Monque Worker, the Management API and the Dashboard in one Effect application on
Bun. All three use one scheduler.

## Run

Install the tools from the [repository README](../../README.md#development) and start MongoDB. Then run
these commands in the repository root:

```sh
vp install --frozen-lockfile
vp run --filter './packages/*' build
OPERATOR_PASSWORD=choose-an-operator-password \
VIEWER_PASSWORD=choose-a-viewer-password \
vp run @monque/effect-host#start
```

Open `http://127.0.0.1:3000/ops/dashboard`. Sign in as `operator` or `viewer` with the password that you
chose. A viewer can only read. An operator can run all actions except delete.

At each start the application adds one `receipt` Job. Its Worker writes a document with the ID of the Job
to the `receipts` collection. If the Worker runs twice for one Job, it writes the same document again.

The server listens only on `127.0.0.1` and uses HTTP Basic authentication. For remote access, use HTTPS
and the login of your own application.

## Configuration

| Variable            | Default                                            | Meaning                                |
| ------------------- | -------------------------------------------------- | -------------------------------------- |
| `MONGO_URI`         | `mongodb://127.0.0.1:27017/?directConnection=true` | MongoDB connection string              |
| `MONGO_DATABASE`    | `monque_effect_example`                            | Name of the database                   |
| `PORT`              | `3000`                                             | HTTP port                              |
| `MANAGEMENT_PATH`   | `/ops/control`                                     | Mount path of the Management API       |
| `DASHBOARD_PATH`    | `/ops/dashboard`                                   | Mount path of the Dashboard            |
| `OPERATOR_PASSWORD` | required                                           | Password of `operator`                 |
| `VIEWER_PASSWORD`   | required                                           | Password of `viewer`                   |
| `READ_ONLY`         | `false`                                            | `true` rejects all actions             |
| `MONQUE_TRACING`    | `false`                                            | `true` prints the spans to the console |

A mount path starts with a slash and does not end with one. One path must not contain the other.

## Where to look

- `src/host.ts` connects the scheduler, the authentication middleware, the routes and the server.
- `src/options.ts` reads the configuration.
- `src/tracing.ts` sets up `@effect/opentelemetry`. Monque uses the tracer that this Layer provides.

## Shutdown

SIGINT and SIGTERM stop the application. It finishes the HTTP requests, then stops Monque, then closes
MongoDB and then exports the last spans.

Monque waits up to five seconds for active Jobs and then interrupts their Workers. Another scheduler can
run an interrupted Job again.
