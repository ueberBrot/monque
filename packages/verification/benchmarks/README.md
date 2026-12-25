# Benchmarks

All commands run from the repository root and need the built packages:

```sh
vp run --filter @monque/core --filter @monque/management build
```

| Command                                 | Measures                                                         | Needs           |
| --------------------------------------- | ---------------------------------------------------------------- | --------------- |
| `vp run @monque/verification#benchmark` | Throughput, start latency, commands per job, Management requests | A local MongoDB |
| `vp run benchmark:cpu`                  | CPU time and commands per job                                    | Node.js, Docker |
| `vp run benchmark:footprint`            | Install size, import time, heap and bundle size                  | Node.js, Bun    |

Compare two builds on the same computer, one after the other. Other programs change the results, so repeat
the runs.

## Throughput and latency

```sh
MONQUE_BENCH_URI='mongodb://127.0.0.1:27017/?directConnection=true' \
  vp run @monque/verification#benchmark > /tmp/monque-benchmark.json
```

The benchmark creates a database `monque_benchmark_*` and drops it at the end. If you kill the process, drop
that database yourself. Do not use a production server.

To change the workload, pass a JSON file. These are the defaults:

```json
{
  "jobs": 1000,
  "history": 100000,
  "warmup": 1,
  "repetitions": 3,
  "instances": 1,
  "defaultWorkerConcurrency": 10,
  "instanceConcurrency": 10,
  "payloadBytes": 256,
  "pollIntervalMs": 100,
  "pollingRounds": 6,
  "pollingIntervalMs": 1000
}
```

- One producer enqueues `jobs` jobs one by one. Every instance runs in the same process and has one worker
  that does nothing.
- The start latency begins before `enqueue()` and ends when the worker starts, so it contains the write.
- Then the benchmark stops the instances and stores `history` completed jobs. It sends the requests of an
  open Dashboard to the Management API, without a browser and without a network.
- A command is one `commandStarted` event of the MongoDB driver, also for idle polls and change streams.

`vp run test:benchmark` tests the benchmark itself. It needs a local MongoDB too.

## CPU time

`benchmark:cpu` runs ten rounds of 2,000 empty jobs. To compare two builds, pass both entry files:

```sh
node packages/verification/benchmarks/cpu.mts \
  "$PWD/packages/core/dist/index.mjs" /path/to/other/packages/core/dist/index.mjs
```

## Install size

`benchmark:footprint` installs the packages in an empty project. To measure a published version of core, run
`node packages/verification/benchmarks/footprint.mts 1.22.0`.
