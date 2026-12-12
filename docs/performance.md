# Performance

Every number below comes from `bun run bench` (measurement) and `bun run size` (size). The raw values are in `docs/bench-latest.json`. The size budget breaks CI when exceeded; the benchmark is manual and compared on every change to a hot path (see `docs/improvement-loop.md`).

Machine: AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux. Median of 3 runs.

## Size (gzip, minified, tree-shaken)

| Package                          | Size    | Budget  | Note                                                                                                                        |
| -------------------------------- | ------- | ------- | --------------------------------------------------------------------------------------------------------------------------- |
| `kit-realtime/protocol` (client) | 1314 B  | 1450 B  | no server code (checked)                                                                                                    |
| `kit-realtime-client`            | 2075 B  | 2350 B  | no server code (checked)                                                                                                    |
| `kit-react`                      | 496 B   | 700 B   | with `react` external                                                                                                       |
| `kit-tools`                      | 1385 B  | 1550 B  |                                                                                                                             |
| `kit-ai`                         | 8577 B  | 9400 B  | provider, cost ledger, loop, defenses                                                                                       |
| `kit-mcp`                        | 3304 B  | 3700 B  |                                                                                                                             |
| `kit-realtime` (server)          | 4594 B  | 5100 B  | hub, channels, outbox                                                                                                       |
| `kit-queue` (server)             | 7893 B  | 8300 B  | definition, worker, recurring jobs, memory                                                                                  |
| `kit-queue/postgres` (server)    | 2978 B  | 3000 B  | Postgres repository and driver                                                                                              |
| `kit-mail` (server)              | 5700 B  | 6200 B  | providers, templates, layout, suppression                                                                                   |
| `kit-mail/queue` (server)        | 1996 B  | 2200 B  | `Mailer` on top of the queue (attachments and per-recipient context: +211 B; budget raised from 2000 to 2200)               |
| `kit-workflow` (server)          | 12968 B | 13000 B | engine, reducer, declaration, signals, typed requests, agent outputs, in-memory storage (kit-ai and kit-tools are external) |
| `kit-workflow/postgres` (server) | 1000 B  | 1200 B  | Postgres storage                                                                                                            |
| `kit-workflow/queue` (server)    | 1021 B  | 1030 B  | one job per step on top of the queue                                                                                        |

Method: `scripts/measure-size.ts` bundles each package's `dist/` with `Bun.build` (minify, `browser` or `bun` target) and compresses it with gzip. Browser packages also fail if the bundle contains server-only identifiers.

## Realtime hub: delivery to N sockets

Scenario: 2000 real WebSocket sockets, opened by 4 load-generator processes, subscribed to the same channel; the server receives the event in the outbox and delivers it to all of them. We compare two ways of delivering, both on the same `Bun.serve` server:

- **naive**: a loop over the sockets, with `JSON.stringify` and `send` per socket (the common approach).
- **hub**: the frame is serialized once and published with `server.publish` (Bun's native pub/sub), with a resume ring per channel.

| Mode  | Sockets | Events      | Deliveries/s | Server cost per event | p50     | p99     | Memory per socket |
| ----- | ------- | ----------- | ------------ | --------------------- | ------- | ------- | ----------------- |
| naive | 2000    | 500 (burst) | 113,590      | 17,584 µs             | 9.6 ms  | 22.1 ms | 4.4 KB            |
| hub   | 2000    | 500 (burst) | 1,519,460    | 26.2 µs               | 13.3 ms | 27.6 ms | 7.3 KB            |
| naive | 2000    | 200 at 50/s | 52,208       | 18,196 µs             | 9.1 ms  | 21.8 ms | 4.4 KB            |
| hub   | 2000    | 200 at 50/s | 55,574       | 113.7 µs              | 8.6 ms  | 20.4 ms | 7.5 KB            |

Honest reading:

- **Throughput and server cost:** the hub delivers 13.4 times more per second in a burst and spends about 550 times less server CPU per event (35.6 µs versus 19.6 ms). At 50 events per second both approaches reach the same throughput (the limit is the generator's rate), but the naive server spends about 140 times more CPU to do it, and that is the cost that grows with the number of sockets.
- **p50 and p99 latency:** they stay between single-digit and tens of milliseconds, limited by the 4 load generators on the same machine (they compete for the same threads). In a burst the hub has a higher p99 because it delivers 13 times more messages in the same interval; the latency number does not measure the server, it measures the generators' read queue. We do not use latency to sell the hub; we sell server CPU and throughput.
- **Memory per socket:** the hub costs more (about 7.3 KB versus 4.4 KB) because each socket keeps a native subscription to the channel and to the heartbeat topic. That is the price of delivering with a single publish, and it is documented, not hidden. With 100 thousand sockets that would be about 730 MB versus 440 MB.
- The 20-socket rows exist to show that the hub does not make the small case worse (p99 of 1.3 ms versus 2.0 ms); memory per socket in those rows is dominated by the fixed cost of the process and is not comparable.

Method: `scripts/bench.ts` starts `scripts/bench/hub-server.ts` in `naive` or `hub` mode, opens the sockets with `scripts/bench/hub-load.ts` in 4 processes, fires the events through the `/burst` endpoint and collects `/stats`. Each scenario runs 3 times and the median counts. Latency is measured in the generator: receive time minus the `sentAt` the server stamped on the frame (same machine, same clock).

## AI: tool loop overhead

A fake provider and an in-memory cost ledger with constant time; it measures only what the kit adds.

| Operation                                                                   | Cost                                                  |
| --------------------------------------------------------------------------- | ----------------------------------------------------- |
| Validate tool input (`isValid`, no allocation)                              | 0.09 µs                                               |
| Validate and explain the error (`checkSchema`)                              | 0.36 µs                                               |
| Estimate cost (integer arithmetic)                                          | 0.004 µs (the direct, text-based version cost 1.6 µs) |
| Loop overhead on a simple answer                                            | 0.61 µs                                               |
| Overhead per tool step                                                      | 1.09 µs                                               |
| Full `runTool` (access, input, execution, output)                           | 0.41 µs                                               |
| Full answer (`answer`: defenses, reservation, loop, settlement, validation) | 7.0 µs                                                |

For comparison, a model call takes hundreds of milliseconds: the kit's overhead is less than 0.001% of it. The budget exists so the kit never becomes the bottleneck and to catch regressions.

Method: `scripts/bench/ai.ts` warms up the JIT, repeats each operation many times with `performance.now()` and reports the average per call.

## Round 0.2.0 (fix for the 18 adoption gaps)

Before and after on the same computer, with unrelated background load (containers from another project running, load average around 4). Queue (`bench:queue`): 1 worker 1,357 to 1,650 jobs/s, 4 workers 4,148 to 4,468, 16 workers 5,564 to 5,140 (run-to-run variation, with Postgres sharing the 12 cores; p99 equal or lower). Hub (`bench`): a burst on 2000 sockets 1,366,715 to 1,519,460 deliveries/s, p99 31.4 to 27.6 ms; 50 events/s no difference; 20 sockets lower p99. AI (full `answer`, constant time): 6.3 to 6.7 µs on the previous base versus 6.8 to 7.5 µs after (3 runs on each side, same load), an increase of about 8%, below the routine's 20% limit, coming from `lockVersion` and the generic history type on the assembly path; the 7.0 µs row above is the measurement from this round.

## How to reproduce

```
bun install
bunx tsc -b && bun run size
bun run bench
```

The size numbers are deterministic; the benchmark numbers vary by a few percent between runs, which is why the median of 3 counts.

## Queue: throughput and latency from enqueue to start

`bun run bench:queue` (`scripts/bench/queue.ts`), median of 3 runs, same machine as the other measurements, Postgres 17.11 in a disposable container (`postgres:17-alpine`, default configuration except `max_connections=500`, local disk, `synchronous_commit` on). The container is removed at the end and only runs while the computer is idle. Raw values in `docs/bench-queue-latest.json`.

| Worker processes | Slots per worker | Jobs per second (claim and complete) | p50 latency | p99 latency |
| ---------------- | ---------------- | ------------------------------------ | ----------- | ----------- |
| 1                | 8                | 1,650                                | 3 ms        | 6 ms        |
| 4                | 8                | 4,468                                | 3 ms        | 5 ms        |
| 16               | 8                | 5,140                                | 3 ms        | 9 ms        |

Method:

- **Throughput:** 20,000 jobs with an empty handler are inserted at once and released 3 seconds later (all workers are already up and idle), and each worker process (`bun`, one `createWorker` with its own pool) drains them. The result is `20000 / (last finished_at - run_at)`, read from the database, so the clock is Postgres's. Each job costs one claim command (shared by up to 8 jobs) and one completion command.
- **Latency:** with the workers idle and woken only by `NOTIFY` (polling is at 1 s), a producer inserts 200 jobs per second for 8 seconds, one `enqueueJob` per job; the handler records `Date.now() - t`, where `t` is taken immediately before the `INSERT`. Same machine, same clock. All 1,600 samples of each run must arrive (the measurement fails if any is missing).
- **One command per claim:** proven by a test (`postgres.test.ts` counts the database round trips: enqueueing, claiming a whole batch, renewing the lease of all in-flight jobs and completing each cost one).

Honest reading:

- Throughput grows almost linearly from 1 to 4 processes (3.1 times) and flattens at 16 (4.1 times): the bottleneck becomes Postgres itself and the machine's 12 cores, which also host the container and the 16 processes. The ceiling is one Postgres instance on one machine; for more, the path is more database cores, not more workers.
- The dominant cost per job is the completion command (one database round trip per job). Batching completions into one command is the next known optimization; it is recorded here and will only land with a measurement that justifies it.
- The 3 ms p50 latency is the `NOTIFY` plus an `UPDATE ... RETURNING` on the same machine; on a real network the round trip adds to it. The p99 of 9 to 10 ms comes from the load generator, the database and the workers sharing the same cores.
- No comparison with another vendor's queue: the point here is to have the number, the method and a budget against regressions, and to prove that claiming never takes more than one database round trip.
