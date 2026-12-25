# Security scan

[deepsec](https://github.com/vercel-labs/deepsec) reviews the code for security bugs with an AI agent. It uses the
login of your local `claude` CLI, so it needs no API key and no Vercel account. Unset `ANTHROPIC_API_KEY` first, or
the scan can bill your API account.

Run it from the repository root. To review the files that the commits of your branch change:

```bash
vp run deepsec:changes
```

The command fails with exit code 1 if it finds something.

`vp run deepsec` takes every command of deepsec. To review a whole package:

```bash
git ls-files packages/core/src | vp run deepsec process --files-from - --concurrency 4
```

To check the findings again and write them to files:

```bash
vp run deepsec revalidate --concurrency 4
vp run deepsec export --format md-dir --out data/monque/reports/findings
```

A review of all packages takes about half an hour of agent time from your Claude subscription. If it stops,
continue with `vp run deepsec process --concurrency 4`. With a list of files, it reviews every file again.

Each prompt contains [INFO.md](./data/monque/INFO.md). Update it if the authorization or the threat model changes. Do
not run `deepsec init` or `deepsec setup`, because they connect a Vercel project.
