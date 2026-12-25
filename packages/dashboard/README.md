# @monque/dashboard

The Dashboard shows the jobs, queues and workers of a Monque scheduler in the browser. This package
contains the built files. Most applications install an adapter that serves them:

- [@monque/dashboard-express](../dashboard-express) for Express
- [@monque/dashboard-effect](../dashboard-effect) for Effect HTTP
- the [Docker image](https://ueberbrot.github.io/monque/dashboard/docker/) for a separate deployment

The Dashboard needs the [Management API](../management).

## Pages

- Queue Views shows the job counts, the worker settings and the pause controls for each Job Name.
- Jobs lists jobs with filters. You can share the address of a filtered list.
- The page of a job shows its payload, its dates and its last error.
- Health shows the state of the scheduler and the actions that you can use.

On the Jobs page you can cancel, retry, reschedule and delete jobs and change their priority. To change
many jobs, select up to 100 of them. If a job cannot change, the Dashboard shows the reason and keeps the
job selected.

The Management API decides which actions a user can run. The Dashboard disables the other actions.

## Screenshots

<table>
  <tr>
    <th>Queue Views</th>
    <th>Jobs</th>
    <th>Health</th>
  </tr>
  <tr>
    <td><a href="../../assets/dashboard/queue-views-light.png"><img src="../../assets/dashboard/queue-views-light.png" width="300" alt="Queue Views in light mode with job counts and worker activity"></a></td>
    <td><a href="../../assets/dashboard/jobs-dark.png"><img src="../../assets/dashboard/jobs-dark.png" width="300" alt="Jobs in dark mode with filters, statuses, timestamps, and actions"></a></td>
    <td><a href="../../assets/dashboard/health-light.png"><img src="../../assets/dashboard/health-light.png" width="300" alt="Health in light mode with scheduler status and action permissions"></a></td>
  </tr>
  <tr>
    <td><a href="../../assets/dashboard/queue-views-light.png">Light</a> · <a href="../../assets/dashboard/queue-views-dark.png">Dark</a></td>
    <td><a href="../../assets/dashboard/jobs-light.png">Light</a> · <a href="../../assets/dashboard/jobs-dark.png">Dark</a></td>
    <td><a href="../../assets/dashboard/health-light.png">Light</a> · <a href="../../assets/dashboard/health-dark.png">Dark</a></td>
  </tr>
</table>

## Write your own adapter

Use this package directly only if you serve the Dashboard from another framework.

```bash
bun add @monque/dashboard
```

| Export                                | Use                                                                     |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `getDashboardAssetDirectory()`        | Directory with the files to serve. Fingerprinted files are in `assets`. |
| `getDashboardContentSecurityPolicy()` | `Content-Security-Policy` header to send with the HTML.                 |
| `getDashboardHtmlEntrypointPath()`    | Path of the HTML file.                                                  |
| `parseDashboardRuntimeConfig()`       | Checks the mount path, the API URL and the refresh interval.            |
| `renderDashboardHtml()`               | Writes the configuration and the mount path into the HTML.              |
| `shouldServeDashboardHtml()`          | Tells if a path is a page and not a file.                               |

The package has no React component to embed.

To work on the Dashboard, see [dashboard-dev](../../apps/dashboard-dev/README.md).
