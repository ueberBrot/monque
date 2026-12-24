# @monque/dashboard-dev

Use this application to work on the Dashboard. It runs the Dashboard with mock data, with a scheduler on
a local MongoDB, or with your own Management API.

To add the Dashboard to your application, use
[`@monque/dashboard-express`](../../packages/dashboard-express/README.md) or
[`@monque/dashboard-effect`](../../packages/dashboard-effect/README.md).

## Mock data

Install the tools from the [repository README](../../README.md#development). Then run these commands in
the repository root:

```bash
vp install
vp run @monque/dashboard-dev#build
vp run @monque/dashboard-dev#dev
```

Open the URL that Vite prints, normally `http://localhost:3400`. Select the test data in the Development
menu of the page. Your changes are lost when the server restarts.

## Local MongoDB

You need Docker Compose. From the repository root:

```bash
docker compose -f apps/dashboard-dev/compose.yml up -d --wait
vp run @monque/dashboard-dev#dev:db
```

The server starts a scheduler with demo Workers. It adds 170 sample jobs to a new database, and new demo
jobs every 15 seconds. Some of them fail so that you can see retries. The scheduler stops with the server.

To delete the data, stop the server and run:

```bash
docker compose -f apps/dashboard-dev/compose.yml down -v
```

If MongoDB elects no primary with an old volume, the container has another hostname than before. Find the
old name under `localConfigSetName` in the MongoDB logs. Set `MONQUE_ATLAS_HOSTNAME` to this name before
you start Compose.

## Your own Management API

Copy the [example file](.env.example) from the repository root:

```bash
cp apps/dashboard-dev/.env.example apps/dashboard-dev/.env.local
```

Set the mode and the mount URL of your Management API in `apps/dashboard-dev/.env.local`. Do not add
`/rpc` to the URL:

```dotenv
MONQUE_DASHBOARD_DEV_MODE=live
MONQUE_DASHBOARD_DEV_LIVE_API_BASE_URL=http://localhost:3000/ops
```

Start the server with `vp run @monque/dashboard-dev#dev`. It forwards the requests of the browser to this
URL, so actions change your data. Add `http://localhost:3400` to the `trustedOrigins` of your Management
API. Without it, the API rejects the requests.

## Configuration

Set these variables in `apps/dashboard-dev/.env.local` or in your shell. Then restart the server.

| Variable                                 | Default                                            | Meaning                                                 |
| ---------------------------------------- | -------------------------------------------------- | ------------------------------------------------------- |
| `MONQUE_DASHBOARD_DEV_MODE`              | `mock`                                             | `mock`, `db` or `live`. The task `dev:db` selects `db`. |
| `MONQUE_DASHBOARD_DEV_SCENARIO`          | `pending-jobs`                                     | Mock data at the start                                  |
| `MONQUE_DASHBOARD_DEV_MONGO_URI`         | `mongodb://127.0.0.1:27018/?directConnection=true` | MongoDB of the `db` mode                                |
| `MONQUE_DASHBOARD_DEV_DATABASE_NAME`     | `monque_dashboard_dev`                             | Database of the `db` mode                               |
| `MONQUE_DASHBOARD_DEV_LIVE_API_BASE_URL` | required for `live`                                | Mount URL of your Management API                        |

The scenarios are `pending-jobs`, `failed-jobs`, `large-dataset`, `empty-state`, `unauthorized`,
`forbidden`, `read-only`, `api-error` and `mutation-conflict`.

## Effect host

This command runs the built Dashboard in the [Effect host example](../../examples/effect-host/README.md):

```sh
MONGO_URI='mongodb://127.0.0.1:27018/?directConnection=true' \
OPERATOR_PASSWORD=operator-secret VIEWER_PASSWORD=viewer-secret \
vp run @monque/dashboard-dev#start:effect
```

Open `http://127.0.0.1:3000/ops/dashboard` and sign in as `operator` or `viewer`.

## Tests

Run these commands in `apps/dashboard-dev`:

```bash
vp run test:unit

docker compose up -d --wait
vp exec playwright install chromium
vp run test:e2e
```

The browser tests use the Dashboard through Express, Effect and MongoDB, on desktop and mobile. Each test
has its own database. To use another MongoDB, set `MONQUE_DASHBOARD_TEST_MONGO_URI`.

```bash
vp run test:e2e --project=mongo-desktop-auth
vp exec playwright show-report
```

The report is in `playwright-report`. The screenshots and traces of failed tests are in `test-results`.
