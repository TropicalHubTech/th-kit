# Performance

Every number below comes from `bun run bench`, `bun run bench:queue`, `bun run bench:workflow`, `bun run bench:auth` (measurement) and `bun run size` (size). The raw values are in `docs/bench-latest.json` and `docs/size-latest.json`. The size budget breaks CI when exceeded; the benchmarks are manual and compared on every change to a hot path (see `docs/improvement-loop.md`).

## How the numbers stay honest

- A number written here or in a README is preceded by a marker such as `<!-- bench:mcp.floor.requestsPerSecond -->`, which names its path in the JSON. `bun run check:bench` (part of `verify` and of CI) fails when a marked number differs from the JSON by more than rounding or 1%. CI never runs a benchmark: shared machines are too noisy.
- Every run waits for a quiet machine: 1-minute load average below 2.5 and processes outside the benchmark using at most one core together and half a core each. They are sampled while the run executes, and a run that gets disturbed is discarded and repeated. A part that stays disturbed publishes nothing. Each accepted run records its date, load and the CPU used by others in the JSON.
- `check:bench` proves that the text matches the JSON, not that the JSON was measured on the current code: rerun the matching benchmark after changing a hot path.

Machine: AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux. Median of 3 runs. It is a desktop computer: expect other absolute numbers on a server.

## Size (gzip, minified, tree-shaken)

| Package                                  | Size                                                                           | Budget                                                                           | Note                                                                                                                        |
| ---------------------------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `kit-realtime/protocol` (client)         | <!-- bench:size.sizes.kit-realtime/protocol.gzipBytes -->1,335 B               | <!-- bench:size.sizes.kit-realtime/protocol.budgetBytes -->1,450 B               | no server code (checked)                                                                                                    |
| `kit-realtime-client`                    | <!-- bench:size.sizes.kit-realtime-client.gzipBytes -->2,392 B                 | <!-- bench:size.sizes.kit-realtime-client.budgetBytes -->2,450 B                 | no server code (checked)                                                                                                    |
| `kit-react`                              | <!-- bench:size.sizes.kit-react.gzipBytes -->496 B                             | <!-- bench:size.sizes.kit-react.budgetBytes -->700 B                             | with `react` external                                                                                                       |
| `kit-tools`                              | <!-- bench:size.sizes.kit-tools.gzipBytes -->1,947 B                           | <!-- bench:size.sizes.kit-tools.budgetBytes -->2,000 B                           | tool declaration, validation, approval check                                                                                |
| `kit-ai`                                 | <!-- bench:size.sizes.kit-ai.gzipBytes -->15,473 B                             | <!-- bench:size.sizes.kit-ai.budgetBytes -->15,600 B                             | gateway and fake, cost ledger, prices, loop, defenses, tool approval, subagents                                             |
| `kit-mcp`                                | <!-- bench:size.sizes.kit-mcp.gzipBytes -->6,578 B                             | <!-- bench:size.sizes.kit-mcp.budgetBytes -->6,700 B                             | tools, auth, limits, approval gate refusal                                                                                  |
| `kit-mcp/client`                         | <!-- bench:size.sizes.kit-mcp/client.gzipBytes -->4,819 B                      | <!-- bench:size.sizes.kit-mcp/client.budgetBytes -->4,950 B                      | remote tools, modern/legacy negotiation, SSE reader, mapping and typed errors                                               |
| `kit-chat` (server)                      | <!-- bench:size.sizes.kit-chat.gzipBytes -->3,673 B                            | <!-- bench:size.sizes.kit-chat.budgetBytes -->3,900 B                            | conversations, store and memory (kit-ai is external)                                                                        |
| `kit-chat/server` (server)               | <!-- bench:size.sizes.kit-chat/server.gzipBytes -->2,946 B                     | <!-- bench:size.sizes.kit-chat/server.budgetBytes -->3,200 B                     | SSE/AG-UI endpoint, auth hook and disconnect cancellation                                                                   |
| `kit-chat/postgres` (server)             | <!-- bench:size.sizes.kit-chat/postgres.gzipBytes -->1,769 B                   | <!-- bench:size.sizes.kit-chat/postgres.budgetBytes -->1,900 B                   | Postgres conversation and turn store                                                                                        |
| `kit-chat/protocol` (client-safe)        | <!-- bench:size.sizes.kit-chat/protocol.gzipBytes -->219 B                     | <!-- bench:size.sizes.kit-chat/protocol.budgetBytes -->300 B                     | wire types and request shapes                                                                                               |
| `kit-chat/ag-ui`                         | <!-- bench:size.sizes.kit-chat/ag-ui.gzipBytes -->786 B                        | <!-- bench:size.sizes.kit-chat/ag-ui.budgetBytes -->900 B                        | chat events to AG-UI events                                                                                                 |
| `kit-chat/client`                        | <!-- bench:size.sizes.kit-chat/client.gzipBytes -->1,574 B                     | <!-- bench:size.sizes.kit-chat/client.budgetBytes -->1,700 B                     | framework-free SSE client                                                                                                   |
| `kit-chat/controller`                    | <!-- bench:size.sizes.kit-chat/controller.gzipBytes -->1,165 B                 | <!-- bench:size.sizes.kit-chat/controller.budgetBytes -->1,300 B                 | headless conversation state and cancellation                                                                                |
| `kit-chat/react` (react external)        | <!-- bench:size.sizes.kit-chat/react.gzipBytes -->391 B                        | <!-- bench:size.sizes.kit-chat/react.budgetBytes -->500 B                        | provider and hooks, no visual component                                                                                     |
| `kit-media` (server)                     | <!-- bench:size.sizes.kit-media.gzipBytes -->2,387 B                           | <!-- bench:size.sizes.kit-media.budgetBytes -->2,600 B                           | image, speech and transcription providers, fake and storage helpers                                                         |
| `kit-media/server` (server)              | <!-- bench:size.sizes.kit-media/server.gzipBytes -->1,691 B                    | <!-- bench:size.sizes.kit-media/server.budgetBytes -->1,800 B                    | JSON actions with auth hook and typed errors                                                                                |
| `kit-media/client`                       | <!-- bench:size.sizes.kit-media/client.gzipBytes -->1,131 B                    | <!-- bench:size.sizes.kit-media/client.budgetBytes -->1,300 B                    | framework-free media client                                                                                                 |
| `kit-media/react` (react external)       | <!-- bench:size.sizes.kit-media/react.gzipBytes -->746 B                       | <!-- bench:size.sizes.kit-media/react.budgetBytes -->850 B                       | provider, image, speech and transcription hooks                                                                             |
| `kit-rag` (server)                       | <!-- bench:size.sizes.kit-rag.gzipBytes -->4,541 B                             | <!-- bench:size.sizes.kit-rag.budgetBytes -->4,800 B                             | chunking, provider/fake, cache, memory store and tool (kit-tools external)                                                  |
| `kit-rag/server` (server)                | <!-- bench:size.sizes.kit-rag/server.gzipBytes -->1,264 B                      | <!-- bench:size.sizes.kit-rag/server.budgetBytes -->1,400 B                      | JSON routes with scope from authenticate                                                                                    |
| `kit-rag/postgres` (server)              | <!-- bench:size.sizes.kit-rag/postgres.gzipBytes -->1,382 B                    | <!-- bench:size.sizes.kit-rag/postgres.budgetBytes -->1,550 B                    | Postgres vector store and SQL cosine search                                                                                 |
| `kit-rag/client`                         | <!-- bench:size.sizes.kit-rag/client.gzipBytes -->845 B                        | <!-- bench:size.sizes.kit-rag/client.budgetBytes -->1,000 B                      | framework-free RAG client                                                                                                   |
| `kit-rag/react` (react external)         | <!-- bench:size.sizes.kit-rag/react.gzipBytes -->831 B                         | <!-- bench:size.sizes.kit-rag/react.budgetBytes -->950 B                         | provider, search and index hooks                                                                                            |
| `kit-realtime` (server)                  | <!-- bench:size.sizes.kit-realtime.gzipBytes -->6,109 B                        | <!-- bench:size.sizes.kit-realtime.budgetBytes -->6,250 B                        | hub, channels, outbox                                                                                                       |
| `kit-queue` (server)                     | <!-- bench:size.sizes.kit-queue.gzipBytes -->8,395 B                           | <!-- bench:size.sizes.kit-queue.budgetBytes -->8,450 B                           | definition, worker, recurring jobs, memory                                                                                  |
| `kit-queue/postgres` (server)            | <!-- bench:size.sizes.kit-queue/postgres.gzipBytes -->2,978 B                  | <!-- bench:size.sizes.kit-queue/postgres.budgetBytes -->3,000 B                  | Postgres repository and driver                                                                                              |
| `kit-mail` (server)                      | <!-- bench:size.sizes.kit-mail.gzipBytes -->9,457 B                            | <!-- bench:size.sizes.kit-mail.budgetBytes -->9,600 B                            | providers, templates, layout, suppression                                                                                   |
| `kit-mail/queue` (server)                | <!-- bench:size.sizes.kit-mail/queue.gzipBytes -->2,111 B                      | <!-- bench:size.sizes.kit-mail/queue.budgetBytes -->2,200 B                      | `Mailer` on top of the queue                                                                                                |
| `kit-workflow` (server)                  | <!-- bench:size.sizes.kit-workflow.gzipBytes -->17,807 B                       | <!-- bench:size.sizes.kit-workflow.budgetBytes -->17,850 B                       | engine, reducer, declaration, signals, typed requests, agent outputs, in-memory storage (kit-ai and kit-tools are external) |
| `kit-workflow/postgres` (server)         | <!-- bench:size.sizes.kit-workflow/postgres.gzipBytes -->1,452 B               | <!-- bench:size.sizes.kit-workflow/postgres.budgetBytes -->1,500 B               | Postgres storage                                                                                                            |
| `kit-workflow/queue` (server)            | <!-- bench:size.sizes.kit-workflow/queue.gzipBytes -->1,222 B                  | <!-- bench:size.sizes.kit-workflow/queue.budgetBytes -->1,250 B                  | one job per step on top of the queue                                                                                        |
| `kit-workflow/schedule` (server)         | <!-- bench:size.sizes.kit-workflow/schedule.gzipBytes -->1,211 B               | <!-- bench:size.sizes.kit-workflow/schedule.budgetBytes -->1,350 B               | scheduled workflow and assistant runs on kit-queue recurring entries                                                        |
| `kit-eval` (server)                      | <!-- bench:size.sizes.kit-eval.gzipBytes -->9,422 B                            | <!-- bench:size.sizes.kit-eval.budgetBytes -->9,550 B                            | eval declaration, split, graders, replay, runner, reports, hillclimb (kit-ai, kit-tools and kit-workflow are external)      |
| `kit-auth` (server)                      | <!-- bench:size.sizes.kit-auth.gzipBytes -->8,732 B                            | <!-- bench:size.sizes.kit-auth.budgetBytes -->8,750 B                            | declaration, codes, passwords, sessions, limits, memory store                                                               |
| `kit-auth/postgres` (server)             | <!-- bench:size.sizes.kit-auth/postgres.gzipBytes -->1,760 B                   | <!-- bench:size.sizes.kit-auth/postgres.budgetBytes -->1,850 B                   | Postgres store                                                                                                              |
| `kit-auth/http` (server)                 | <!-- bench:size.sizes.kit-auth/http.gzipBytes -->3,036 B                       | <!-- bench:size.sizes.kit-auth/http.budgetBytes -->3,100 B                       | `Bun.serve` routes and cookies                                                                                              |
| `kit-auth/saml` (server)                 | <!-- bench:size.sizes.kit-auth/saml.gzipBytes -->4,534 B                       | <!-- bench:size.sizes.kit-auth/saml.budgetBytes -->4,800 B                       | SAML single sign-on, routes included (its two optional peers are external)                                                  |
| `kit-auth/client` (client)               | <!-- bench:size.sizes.kit-auth/client.gzipBytes -->2,491 B                     | <!-- bench:size.sizes.kit-auth/client.budgetBytes -->2,500 B                     | no server code (checked), with the fake client                                                                              |
| `kit-auth/react`                         | <!-- bench:size.sizes.kit-auth/react.gzipBytes -->334 B                        | <!-- bench:size.sizes.kit-auth/react.budgetBytes -->450 B                        | with `react` external                                                                                                       |
| `kit-slack` (server)                     | <!-- bench:size.sizes.kit-slack.gzipBytes -->32,440 B                          | <!-- bench:size.sizes.kit-slack.budgetBytes -->32,500 B                          | connection, listening with an audience, journal, reads, sends, fake not included (kit-tools is external)                    |
| `kit-slack/tools` (server)               | <!-- bench:size.sizes.kit-slack/tools.gzipBytes -->3,478 B                     | <!-- bench:size.sizes.kit-slack/tools.budgetBytes -->3,550 B                     | AI tools, reads apart from writes                                                                                           |
| `kit-access` (server)                    | <!-- bench:size.sizes.kit-access.gzipBytes -->3,698 B                          | <!-- bench:size.sizes.kit-access.budgetBytes -->3,700 B                          | declaration, decision, roles and holders, memory store                                                                      |
| `kit-access/postgres` (server)           | <!-- bench:size.sizes.kit-access/postgres.gzipBytes -->1,875 B                 | <!-- bench:size.sizes.kit-access/postgres.budgetBytes -->1,950 B                 | Postgres store                                                                                                              |
| `kit-access/policy` (client)             | <!-- bench:size.sizes.kit-access/policy.gzipBytes -->851 B                     | <!-- bench:size.sizes.kit-access/policy.budgetBytes -->900 B                     | declaration and decision; no server code                                                                                    |
| `kit-audit` (client)                     | <!-- bench:size.sizes.kit-audit/core.gzipBytes -->20,040 B                     | <!-- bench:size.sizes.kit-audit/core.budgetBytes -->20,350 B                     | recorder, redaction, mutation auditor and the analysis of device data; no server code                                       |
| `kit-audit/browser` (client)             | <!-- bench:size.sizes.kit-audit/browser.gzipBytes -->10,775 B                  | <!-- bench:size.sizes.kit-audit/browser.budgetBytes -->10,850 B                  | what a page pays: capture and HTTP transport; no server code                                                                |
| `kit-audit/browser` device data (client) | <!-- bench:size.sizes.kit-audit/browser/device/collector.gzipBytes -->24,074 B | <!-- bench:size.sizes.kit-audit/browser/device/collector.budgetBytes -->24,450 B | loaded only when turned on                                                                                                  |
| `kit-audit/react` (react external)       | <!-- bench:size.sizes.kit-audit/react.gzipBytes -->9,933 B                     | <!-- bench:size.sizes.kit-audit/react.budgetBytes -->10,000 B                    | provider and hook, with the browser part                                                                                    |
| `kit-audit/solid` (solid external)       | <!-- bench:size.sizes.kit-audit/solid.gzipBytes -->11,953 B                    | <!-- bench:size.sizes.kit-audit/solid.budgetBytes -->12,150 B                    | the same for Solid, with the mutation auditor                                                                               |
| `kit-audit/node` (server)                | <!-- bench:size.sizes.kit-audit/node.gzipBytes -->6,578 B                      | <!-- bench:size.sizes.kit-audit/node.budgetBytes -->6,600 B                      | middleware and outgoing calls                                                                                               |
| `kit-audit/hubspot` (server)             | <!-- bench:size.sizes.kit-audit/hubspot.gzipBytes -->13,132 B                  | <!-- bench:size.sizes.kit-audit/hubspot.budgetBytes -->13,700 B                  | stored record: append, prune, read, search                                                                                  |
| `kit-audit/otel` (server)                | <!-- bench:size.sizes.kit-audit/otel.gzipBytes -->3,562 B                      | <!-- bench:size.sizes.kit-audit/otel.budgetBytes -->3,750 B                      | log records and metrics                                                                                                     |
| `kit-audit/cli` (server)                 | <!-- bench:size.sizes.kit-audit/cli.gzipBytes -->34,358 B                      | <!-- bench:size.sizes.kit-audit/cli.budgetBytes -->35,800 B                      | the `th-audit` command                                                                                                      |
| `kit-upload` (server)                    | <!-- bench:size.sizes.kit-upload.gzipBytes -->9,365 B                          | <!-- bench:size.sizes.kit-upload.budgetBytes -->9,500 B                          | engine, tus over HTTP, type detection, file answers, memory stores                                                          |
| `kit-upload/postgres` (server)           | <!-- bench:size.sizes.kit-upload/postgres.gzipBytes -->913 B                   | <!-- bench:size.sizes.kit-upload/postgres.budgetBytes -->1,000 B                 | Postgres store                                                                                                              |
| `kit-upload/folder` (server)             | <!-- bench:size.sizes.kit-upload/folder.gzipBytes -->949 B                     | <!-- bench:size.sizes.kit-upload/folder.budgetBytes -->1,050 B                   | files in a folder                                                                                                           |
| `kit-upload/s3` (server)                 | <!-- bench:size.sizes.kit-upload/s3.gzipBytes -->3,264 B                       | <!-- bench:size.sizes.kit-upload/s3.budgetBytes -->3,450 B                       | files in S3: signature, multipart, direct parts                                                                             |
| `kit-upload/protocol` (client)           | <!-- bench:size.sizes.kit-upload/protocol.gzipBytes -->1,269 B                 | <!-- bench:size.sizes.kit-upload/protocol.budgetBytes -->1,350 B                 | declaration and checks; no server code                                                                                      |
| `kit-upload/client` (client)             | <!-- bench:size.sizes.kit-upload/client.gzipBytes -->7,594 B                   | <!-- bench:size.sizes.kit-upload/client.budgetBytes -->7,700 B                   | queue, parts, resume, drop, paste, preview; no server code                                                                  |
| `kit-upload/react` (react external)      | <!-- bench:size.sizes.kit-upload/react.gzipBytes -->2,973 B                    | <!-- bench:size.sizes.kit-upload/react.budgetBytes -->3,050 B                    | hooks                                                                                                                       |
| `kit-upload/pictures` (server)           | <!-- bench:size.sizes.kit-upload/pictures.gzipBytes -->6,001 B                 | <!-- bench:size.sizes.kit-upload/pictures.budgetBytes -->6,100 B                 | treatment of photos and logos, with `sharp` external; not part of `kit-upload`                                              |
| `kit-upload/pictures/client` (client)    | <!-- bench:size.sizes.kit-upload/pictures/client.gzipBytes -->831 B            | <!-- bench:size.sizes.kit-upload/pictures/client.budgetBytes -->900 B            | reading the picture a person chose; no server code                                                                          |
| `kit-drafts` (client)                    | <!-- bench:size.sizes.kit-drafts.gzipBytes -->3,785 B                          | <!-- bench:size.sizes.kit-drafts.budgetBytes -->3,800 B                          | core: store, queue, key, reconcile; no DOM, no server code                                                                  |
| `kit-drafts/protocol` (client)           | <!-- bench:size.sizes.kit-drafts/protocol.gzipBytes -->709 B                   | <!-- bench:size.sizes.kit-drafts/protocol.budgetBytes -->800 B                   | the draft, its key and its checks; no server code                                                                           |
| `kit-drafts/browser` (client)            | <!-- bench:size.sizes.kit-drafts/browser.gzipBytes -->5,541 B                  | <!-- bench:size.sizes.kit-drafts/browser.budgetBytes -->5,650 B                  | core, IndexedDB, account over fetch, lock and channel between tabs, the runtime of the page                                 |
| `kit-drafts/react` (react external)      | <!-- bench:size.sizes.kit-drafts/react.gzipBytes -->2,472 B                    | <!-- bench:size.sizes.kit-drafts/react.budgetBytes -->2,500 B                    | hooks                                                                                                                       |
| `kit-drafts/server` (server)             | <!-- bench:size.sizes.kit-drafts/server.gzipBytes -->2,077 B                   | <!-- bench:size.sizes.kit-drafts/server.budgetBytes -->2,150 B                   | routes, memory repository                                                                                                   |
| `kit-drafts/postgres` (server)           | <!-- bench:size.sizes.kit-drafts/postgres.gzipBytes -->991 B                   | <!-- bench:size.sizes.kit-drafts/postgres.budgetBytes -->1,000 B                 | Postgres repository                                                                                                         |
| `kit-acceptance` (client)                | <!-- bench:size.sizes.kit-acceptance.gzipBytes -->4,915 B                      | <!-- bench:size.sizes.kit-acceptance.budgetBytes -->4,950 B                      | package parser, decision check, notes, dynamic sections, memory store                                                       |
| `kit-acceptance/access` (server)         | <!-- bench:size.sizes.kit-acceptance/access.gzipBytes -->928 B                 | <!-- bench:size.sizes.kit-acceptance/access.budgetBytes -->1,000 B               | preview access code derivation, hash check and signed session                                                               |
| `kit-acceptance/node` (server)           | <!-- bench:size.sizes.kit-acceptance/node.gzipBytes -->3,579 B                 | <!-- bench:size.sizes.kit-acceptance/node.budgetBytes -->3,600 B                 | package files loader                                                                                                        |
| `kit-acceptance/hubspot` (server)        | <!-- bench:size.sizes.kit-acceptance/hubspot.gzipBytes -->1,813 B              | <!-- bench:size.sizes.kit-acceptance/hubspot.budgetBytes -->1,900 B              | HubSpot record notes store (kit-hubspot is external)                                                                        |

Method: `scripts/measure-size.ts` bundles each package's `dist/` with `Bun.build` (minify, `browser` or `bun` target) and compresses it with gzip. Browser packages also fail if the bundle contains server-only identifiers.

## Slack: calls per message and delivery on the fake

`bun run bench:slack` runs the real kit against the in-memory fake Slack (no network, so these are the kit's own cost, not Slack's latency): <!-- bench:slack.people -->31 connected people who all listen, two active private channels, and one more person saying <!-- bench:slack.messages -->300 messages in turn, alternating between the channels.

| What                                                                                           | Measured                                                            |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `conversations.members` calls per message in a private channel                                 | <!-- bench:slack.callsPerPrivateMessage.conversationsMembers -->1   |
| `conversations.info` calls per message                                                         | <!-- bench:slack.callsPerPrivateMessage.conversationsInfo -->0      |
| Authorization list calls per message                                                           | <!-- bench:slack.callsPerPrivateMessage.authorizationsList -->0     |
| Messages decided and delivered to 31 people, one process                                       | <!-- bench:slack.messagesPerSecond -->981 per second                |
| Slack calls to list <!-- bench:slack.listing.conversations -->1,000 conversations (200 a page) | <!-- bench:slack.listing.slackCalls -->5 `conversations.list` calls |

The fake answers at once: a real workspace adds Slack's latency to every call, and `conversations.members` (Tier 4) and `conversations.list` (Tier 2) have their own rate limits.

## Realtime hub: delivery to N sockets

Scenario: 2000 real WebSocket sockets, opened by 4 load-generator processes, subscribed to the same channel; the server receives the event in the outbox and delivers it to all of them. We compare two ways of delivering, both on the same `Bun.serve` server:

- **naive**: a loop over the sockets, with `JSON.stringify` and `send` per socket (the common approach).
- **hub**: the frame is serialized once and published with `server.publish` (Bun's native pub/sub), with a resume ring per channel.

| Mode  | Sockets | Events      | Deliveries/s                                                                          | Server cost per event                                                                      | p50                                                                    | p99                                                                     | Memory per socket                                                                     |
| ----- | ------- | ----------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| naive | 2000    | 500 (burst) | <!-- bench:results[mode=naive,sockets=2000,events=500].deliveriesPerSecond -->125,912 | <!-- bench:results[mode=naive,sockets=2000,events=500].ingestMicrosPerEvent -->15,862.2 µs | <!-- bench:results[mode=naive,sockets=2000,events=500].p50Ms -->8.0 ms | <!-- bench:results[mode=naive,sockets=2000,events=500].p99Ms -->17.2 ms | <!-- bench:results[mode=naive,sockets=2000,events=500].bytesPerSocket /1000 -->4.6 KB |
| hub   | 2000    | 500 (burst) | <!-- bench:results[mode=hub,sockets=2000,events=500].deliveriesPerSecond -->1,641,944 | <!-- bench:results[mode=hub,sockets=2000,events=500].ingestMicrosPerEvent -->24.9 µs       | <!-- bench:results[mode=hub,sockets=2000,events=500].p50Ms -->12.3 ms  | <!-- bench:results[mode=hub,sockets=2000,events=500].p99Ms -->25.9 ms   | <!-- bench:results[mode=hub,sockets=2000,events=500].bytesPerSocket /1000 -->7.0 KB   |
| naive | 2000    | 200 at 50/s | <!-- bench:results[mode=naive,sockets=2000,events=200].deliveriesPerSecond -->53,818  | <!-- bench:results[mode=naive,sockets=2000,events=200].ingestMicrosPerEvent -->17,074.2 µs | <!-- bench:results[mode=naive,sockets=2000,events=200].p50Ms -->8.7 ms | <!-- bench:results[mode=naive,sockets=2000,events=200].p99Ms -->20.0 ms | <!-- bench:results[mode=naive,sockets=2000,events=200].bytesPerSocket /1000 -->4.4 KB |
| hub   | 2000    | 200 at 50/s | <!-- bench:results[mode=hub,sockets=2000,events=200].deliveriesPerSecond -->58,366    | <!-- bench:results[mode=hub,sockets=2000,events=200].ingestMicrosPerEvent -->112.0 µs      | <!-- bench:results[mode=hub,sockets=2000,events=200].p50Ms -->7.5 ms   | <!-- bench:results[mode=hub,sockets=2000,events=200].p99Ms -->18.5 ms   | <!-- bench:results[mode=hub,sockets=2000,events=200].bytesPerSocket /1000 -->7.1 KB   |

Honest reading:

- **Throughput and server cost:** in a burst the hub delivers <!-- bench:hubSummary.burstThroughputRatio -->13 times more per second and spends <!-- bench:hubSummary.burstCpuPerEventRatio -->637 times less server CPU per event. At 50 events per second both approaches reach the same throughput (the limit is the generator's rate), but the loop spends <!-- bench:hubSummary.steadyCpuPerEventRatio -->152 times more CPU to do it, and that cost grows with the number of sockets.
- **p50 and p99 latency:** they are limited by the 4 load generators on the same machine, which compete for the same threads. In a burst the hub has a higher p99 because it delivers far more messages in the same interval; the latency number measures the generators' read queue, not the server. We do not use latency to sell the hub.
- **Memory per socket:** the hub costs more (<!-- bench:hubSummary.hubKilobytesPerSocket -->7.0 KB against <!-- bench:hubSummary.naiveKilobytesPerSocket -->4.6 KB) because each socket keeps a native subscription to the channel and to the heartbeat topic. With 100 thousand sockets that difference is a few hundred megabytes.
- The 20-socket runs exist to show that the hub does not make the small case worse; memory per socket there is dominated by the fixed cost of the process and is not comparable.

Method: `scripts/bench.ts` starts `scripts/bench/hub-server.ts` in `naive` or `hub` mode, opens the sockets with `scripts/bench/hub-load.ts` in 4 processes, fires the events through the `/burst` endpoint and collects `/stats`. Each scenario runs 3 times and the median counts. Latency is measured in the generator: receive time minus the `sentAt` the server stamped on the frame (same machine, same clock).

## AI: tool loop overhead

A fake provider and an in-memory cost ledger with constant time; it measures only what the kit adds.

| Operation                                                                   | Cost                                                    |
| --------------------------------------------------------------------------- | ------------------------------------------------------- |
| Validate tool input (`isValid`, no allocation)                              | <!-- bench:ai.schemaCheck.isValidMicros -->0.08 µs      |
| Validate and explain the error (`checkSchema`)                              | <!-- bench:ai.schemaCheck.explainingMicros -->0.28 µs   |
| Estimate cost (integer arithmetic)                                          | <!-- bench:ai.costEstimate.arithmeticMicros -->0.004 µs |
| The same estimate the direct, text-based way                                | <!-- bench:ai.costEstimate.straightPortMicros -->1.2 µs |
| Loop overhead on a simple answer                                            | <!-- bench:ai.loop.plainAnswerOverheadMicros -->0.48 µs |
| Overhead per tool step                                                      | <!-- bench:ai.loop.overheadPerStepMicros -->0.84 µs     |
| Full `runTool` (access, input, execution, output)                           | <!-- bench:ai.loop.runToolMicros -->0.36 µs             |
| Full answer (`answer`: defenses, reservation, loop, settlement, validation) | <!-- bench:ai.loop.fullAnswerMicros -->6.5 µs           |

Honest reading: a model call takes hundreds of milliseconds, so this overhead is a few thousandths of one percent of it. The provider and the ledger are stubs that answer in constant time; a real ledger adds its database round trips. The budget exists to catch regressions.

Method: `scripts/bench/ai.ts` warms up the JIT, repeats each operation many times with `performance.now()` and reports the average per call.

## Queue: throughput and latency from enqueue to start

`bun run bench:queue` (`scripts/bench/queue.ts`), median of 3 runs, same machine as the other measurements, Postgres 17.12 in a disposable container (`postgres:17-alpine`, default configuration except `max_connections=500`, local disk, `synchronous_commit` on). The container is removed at the end. Raw values in `docs/bench-latest.json` (`queue`) and `docs/bench-queue-latest.json`.

| Worker processes | Slots per worker | Jobs per second (claim and complete)                     | p50 latency                                     | p99 latency                                     |
| ---------------- | ---------------- | -------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| 1                | 8                | <!-- bench:queue.rows[workers=1].jobsPerSecond -->1,710  | <!-- bench:queue.rows[workers=1].p50Ms -->2 ms  | <!-- bench:queue.rows[workers=1].p99Ms -->3 ms  |
| 4                | 8                | <!-- bench:queue.rows[workers=4].jobsPerSecond -->4,854  | <!-- bench:queue.rows[workers=4].p50Ms -->3 ms  | <!-- bench:queue.rows[workers=4].p99Ms -->4 ms  |
| 16               | 8                | <!-- bench:queue.rows[workers=16].jobsPerSecond -->7,213 | <!-- bench:queue.rows[workers=16].p50Ms -->3 ms | <!-- bench:queue.rows[workers=16].p99Ms -->5 ms |

Method:

- **Throughput:** 20,000 jobs with an empty handler are inserted at once and released 3 seconds later (all workers are already up and idle), and each worker process (`bun`, one `createWorker` with its own pool) drains them. The result is `20000 / (last finished_at - run_at)`, read from the database, so the clock is Postgres's. Each job costs one claim command (shared by up to 8 jobs) and one completion command.
- **Latency:** with the workers idle and woken only by `NOTIFY` (polling is at 1 s), a producer inserts 200 jobs per second for 8 seconds, one `enqueueJob` per job; the handler records `Date.now() - t`, where `t` is taken immediately before the `INSERT`. Same machine, same clock. All 1,600 samples of each run must arrive (the measurement fails if any is missing).
- **One command per claim:** proven by a test (`postgres.test.ts` counts the database round trips: enqueueing, claiming a whole batch, renewing the lease of all in-flight jobs and completing each cost one).

Honest reading:

- Throughput does not grow linearly with processes: the bottleneck becomes Postgres itself and the machine's 12 threads, which also host the container and the workers. The ceiling is one Postgres instance on one machine; for more, the path is more database cores, not more workers.
- The dominant cost per job is the completion command (one database round trip per job). Batching completions into one command is the next known optimization; it is recorded here and will only land with a measurement that justifies it.
- The p50 latency is the `NOTIFY` plus an `UPDATE ... RETURNING` on the same machine; on a real network the round trip adds to it. The p99 includes the load generator, the database and the workers sharing the same cores.

## Workflow: event store, replay, engine and queue

`bun run bench:workflow` (`scripts/bench/workflow.ts`), Postgres 17.12 in a disposable container with its default configuration.

| Append pattern                                                          | In memory, events/s                                                    | Postgres, events/s                                                     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| One writer, one event per append                                        | <!-- bench:workflow.append.memory.sequentialEventsPerSecond -->159,937 | <!-- bench:workflow.append.postgres.sequentialEventsPerSecond -->966   |
| One writer, 10 events per append                                        | <!-- bench:workflow.append.memory.batch10EventsPerSecond -->247,260    | <!-- bench:workflow.append.postgres.batch10EventsPerSecond -->8,514    |
| 16 writers, each on its own run                                         | <!-- bench:workflow.append.memory.parallel16EventsPerSecond -->167,314 | <!-- bench:workflow.append.postgres.parallel16EventsPerSecond -->9,846 |
| 16 writers on one run (optimistic concurrency, losers reload and retry) | <!-- bench:workflow.append.memory.contended16EventsPerSecond -->370    | <!-- bench:workflow.append.postgres.contended16EventsPerSecond -->282  |

| Events in the run | Owner changes only                                      | Signals attached to the state                             |
| ----------------- | ------------------------------------------------------- | --------------------------------------------------------- |
| 100               | <!-- bench:workflow.reducer.owner.e100.ms -->0.012 ms   | <!-- bench:workflow.reducer.signals.e100.ms -->0.020 ms   |
| 1,000             | <!-- bench:workflow.reducer.owner.e1000.ms -->0.105 ms  | <!-- bench:workflow.reducer.signals.e1000.ms -->0.353 ms  |
| 10,000            | <!-- bench:workflow.reducer.owner.e10000.ms -->0.721 ms | <!-- bench:workflow.reducer.signals.e10000.ms -->4.940 ms |

| 10-stage run, fake provider                         | Per step                                                      | Per run                                                       |
| --------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------- |
| Check stages, in-memory store                       | <!-- bench:workflow.engine.memory.checksStepMicros -->31.4 µs | <!-- bench:workflow.engine.memory.checksRunMicros -->314.2 µs |
| Agent and check stages alternating, in-memory store | <!-- bench:workflow.engine.memory.agentsStepMicros -->44.1 µs | <!-- bench:workflow.engine.memory.agentsRunMicros -->440.8 µs |
| Check stages, Postgres store                        | <!-- bench:workflow.engine.postgres.checksStepMs -->2.44 ms   | <!-- bench:workflow.engine.postgres.checksRunMs -->24.4 ms    |
| Agent and check stages alternating, Postgres store  | <!-- bench:workflow.engine.postgres.agentsStepMs -->2.91 ms   | <!-- bench:workflow.engine.postgres.agentsRunMs -->29.1 ms    |

| Through the `/queue` adapter on Postgres                                                                 | p50                                                    | p99                                                    |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------ |
| Run created to first step started (8 slots, <!-- bench:workflow.wake.runsPerSecondArriving -->40 runs/s) | <!-- bench:workflow.wake.wakeP50Ms -->4.9 ms           | <!-- bench:workflow.wake.wakeP99Ms -->8.6 ms           |
| Whole 10-step run, one job per step                                                                      | <!-- bench:workflow.wake.tenStepRunP50Ms -->67.0 ms    | <!-- bench:workflow.wake.tenStepRunP99Ms -->80.1 ms    |
| Answer to an agent's question, to the next step started                                                  | <!-- bench:workflow.answer.answerToStepP50Ms -->4.2 ms | <!-- bench:workflow.answer.answerToStepP99Ms -->6.0 ms |

| Recovery and races                                                                                                                                                                                                                                                            | Measured                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Worker killed mid-step, run finished by another (lease <!-- bench:workflow.resume.leaseMs -->2,000 ms, heartbeat <!-- bench:workflow.resume.heartbeatMs -->500 ms, sweep <!-- bench:workflow.resume.sweepMs -->500 ms), p50 / max of <!-- bench:workflow.resume.samples -->15 | <!-- bench:workflow.resume.p50Ms -->2,062 ms / <!-- bench:workflow.resume.maxMs -->2,102 ms |
| Two simultaneous decisions on one gate, in memory                                                                                                                                                                                                                             | <!-- bench:workflow.gate.memory.decisionsPerSecond -->25,236 decisions/s, exactly one wins  |
| Two simultaneous decisions on one gate, Postgres                                                                                                                                                                                                                              | <!-- bench:workflow.gate.postgres.decisionsPerSecond -->3,071 decisions/s, exactly one wins |
| Two simultaneous answers to one question, <!-- bench:workflow.answer.questions -->200 questions                                                                                                                                                                               | exactly one wins, the other gets `decision_already_answered`                                |
| Memory per run paused at a gate, in-memory store (<!-- bench:workflow.memory.eventsPerRun -->4 events)                                                                                                                                                                        | <!-- bench:workflow.memory.bytesPerPausedRun -->1,130 bytes                                 |

Method: the model is a fake that answers instantly, checks return nothing and actions do nothing, so only the engine, reducer, store and queue are measured. The two engines of a race have separate in-process locks and share the store, as two servers would; the benchmark fails if both win or both lose. The wake-up worker polls only every 60 s, so a step that starts is woken by `NOTIFY`. The resume test kills a worker process with `SIGKILL` while it holds a step and times until a second process, which starts claiming at that moment, has finished the run. The memory figure is the JavaScript heap growth over 20,000 paused runs after forced collection.

Honest reading:

- The Postgres step costs milliseconds because every step commits twice to disk; the engine's own work is the microseconds of the in-memory rows. A step that calls a model costs the model's time.
- Contention on a single run is the slow case on purpose: each loser reloads the whole log and tries again. Real runs have a handful of writers (a step, a signal, a person), not 16 in a loop.
- A dead worker is noticed when its lease expires, so recovery takes about one lease. The default queue lease is 60 s; the <!-- bench:workflow.resume.leaseMs -->2,000 ms used here is a test setting, not a recommendation.
- The engine reloads the log at each step, so the cost of a step grows with the length of the run.

## Tools

`bun run bench` (`scripts/bench/tools.ts`), one thread.

| Operation                                                 | Cost                                                                                                 |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Validate a typical input                                  | <!-- bench:tools.validateInputMicros -->0.078 µs                                                     |
| Reject a bad input, without and with the list of problems | <!-- bench:tools.rejectInputMicros -->0.033 µs / <!-- bench:tools.explainRejectionMicros -->0.334 µs |
| `runTool` minus the function it calls                     | <!-- bench:tools.runToolOverheadMicros -->0.319 µs                                                   |
| Registry lookup plus `runTool`                            | <!-- bench:tools.lookupAndRunMicros -->0.437 µs                                                      |

Honest reading: the tool does nothing and the schema has two properties; validation grows with the size of the schema and of the input.

## Mail

`bun run bench` (`scripts/bench/mail.ts`), one thread. A typical transactional mail: 8 layout blocks, <!-- bench:mail.htmlBytes -->3,643 bytes of HTML and <!-- bench:mail.textBytes -->293 of text.

| Operation                               | Cost                                      |
| --------------------------------------- | ----------------------------------------- |
| Render subject, HTML and text           | <!-- bench:mail.renderMicros -->9.90 µs   |
| `mailer.enqueue` on the in-memory queue | <!-- bench:mail.enqueueMicros -->5.22 µs  |
| `mailer.deliver` with the fake provider | <!-- bench:mail.deliverMicros -->16.69 µs |

Honest reading: nothing leaves the process. A real enqueue adds a Postgres insert and a real send adds the provider's request, both far larger than these figures.

## Auth

`bun run bench:auth` (`scripts/bench/auth.ts`), one request at a time. The account directory is the in-memory fake, so your own account query is not included.

| Operation                    | p50                                                            | p99                                                            | Per second, one at a time                                |
| ---------------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------- |
| `authenticate`, memory store | <!-- bench:auth.memory.authenticate.p50Micros -->1.2 µs        | <!-- bench:auth.memory.authenticate.p99Micros -->7.4 µs        | <!-- bench:auth.memory.authenticate.perSecond -->568,385 |
| `authenticate`, Postgres 17  | <!-- bench:auth.postgres.authenticate.p50Micros -->103 µs      | <!-- bench:auth.postgres.authenticate.p99Micros -->211 µs      | <!-- bench:auth.postgres.authenticate.perSecond -->9,235 |
| Code request, Postgres 17    | <!-- bench:auth.postgres.requestCode.p50Micros /1000 -->5.1 ms | <!-- bench:auth.postgres.requestCode.p99Micros /1000 -->6.5 ms | <!-- bench:auth.postgres.requestCode.perSecond -->194    |

Honest reading: compared with the figures published before the security fixes, a code request got slower and `authenticate` did not change beyond run-to-run noise. A code request is now three committed transactions instead of two (two request counts, each under two advisory locks, the second one for the hourly mail ceiling, then the code write), so its time goes into disk commits and database round trips. Every request of this benchmark comes from one site, so each count also reads that site's earlier requests: the time grows with how busy one site has been. It is rare next to `authenticate`. Password sign-in is not measured here: argon2id dominates it on purpose.

## MCP over `Bun.serve`

`bun run bench` (`scripts/bench/mcp.ts`): one server process, <!-- bench:mcp.loadProcesses -->2 load processes with <!-- bench:mcp.connectionsPerProcess -->32 connections each, <!-- bench:mcp.secondsPerRun -->5 s per run after a 1 s warm-up, 20 tools declared.

| Request                              | Requests/s                                                   | p50                                              | p99                                              | Server CPU per request                                                |
| ------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------ | --------------------------------------------------------------------- |
| Hand-written minimal handler (floor) | <!-- bench:mcp.floor.requestsPerSecond -->58,342             | <!-- bench:mcp.floor.p50Ms -->1.0 ms             | <!-- bench:mcp.floor.p99Ms -->2.4 ms             | <!-- bench:mcp.floor.serverCpuMicrosPerRequest -->20.9 µs             |
| `tools/call`, anonymous              | <!-- bench:mcp.callPublic.requestsPerSecond -->42,025        | <!-- bench:mcp.callPublic.p50Ms -->1.4 ms        | <!-- bench:mcp.callPublic.p99Ms -->3.1 ms        | <!-- bench:mcp.callPublic.serverCpuMicrosPerRequest -->29.5 µs        |
| `tools/call`, authenticated          | <!-- bench:mcp.callAuthenticated.requestsPerSecond -->41,859 | <!-- bench:mcp.callAuthenticated.p50Ms -->1.4 ms | <!-- bench:mcp.callAuthenticated.p99Ms -->3.0 ms | <!-- bench:mcp.callAuthenticated.serverCpuMicrosPerRequest -->29.5 µs |
| `tools/list`, public tools           | <!-- bench:mcp.listPublic.requestsPerSecond -->37,469        | <!-- bench:mcp.listPublic.p50Ms -->1.5 ms        | <!-- bench:mcp.listPublic.p99Ms -->3.1 ms        | <!-- bench:mcp.listPublic.serverCpuMicrosPerRequest -->33.2 µs        |
| `tools/list`, all tools              | <!-- bench:mcp.listAuthenticated.requestsPerSecond -->33,672 | <!-- bench:mcp.listAuthenticated.p50Ms -->1.7 ms | <!-- bench:mcp.listAuthenticated.p99Ms -->3.7 ms | <!-- bench:mcp.listAuthenticated.serverCpuMicrosPerRequest -->37.4 µs |

Honest reading: loopback without TLS, so a deployment spends more on the network than here. The floor only reads the body, parses it and answers a constant; the difference to it is what the protocol, the checks and the tool registry cost. The load processes share the machine with the server, so the requests per second are those of this setup, not the ceiling of the server alone.

## Queue comparison (harness only, no published numbers yet)

`bun run bench:compare` (`scripts/bench/compare.ts`) runs kit-queue, graphile-worker and pg-boss against the same throwaway Postgres on the same machine: the same number of worker processes and slots, a pool of slots plus 4 connections per process, a no-op job, two attempts, `LISTEN/NOTIFY` wake-up with a 1 s polling backstop, a fresh database per run, and the tools taking turns inside each repeat. It measures throughput, enqueue-to-start latency, CPU and enqueue rate. The other tools are pinned and installed only in `benchmarks/compare`, never as a dependency of the kit.

No result is published: the run on this machine never found a quiet enough window, and a comparison measured next to other work is not fair to any of the three. Numbers will appear here when a clean run exists.

Read any future result with the semantics in mind, because the tools do not do the same work per job: kit-queue renews a lease for running jobs and keeps finished rows until a retention purge, graphile-worker deletes a job when it succeeds, and pg-boss keeps completed rows, settles a fetched batch with one command and offers features (schedules, pub/sub, queue policies) that the kit does not.
