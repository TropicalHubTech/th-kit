# th-kit

**Declare a feature. The kit delivers the rest.** Plain Bun bases for job queues, e-mail, AI with tools, agentic workflows with human gates, MCP and realtime, with zero third-party dependencies in the cores, client SDKs and conformance suites.

Every base was born in production and joins the kit only after it proves a second appearance. A feature is a declaration; what does not change between two features lives here, once.

## Start

```bash
bunx thkit
```

A table in your terminal: choose the kits, and they are installed in your project with the guides for your coding agent. For scripts and agents, `bunx thkit add queue mail` asks nothing ([`thkit`](./packages/thkit)).

## Packages

| Package                                                              | What it delivers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | gzip                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@tropicalhub/kit-tools`](./packages/kit-tools)                     | `defineTool`, a registry and `runTool`: a tool declared once, with input and output validation and access control                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | 1.4 KB                                                                                                                                                                                                                                                                                                    |
| [`@tropicalhub/kit-ai`](./packages/kit-ai)                           | providers (Claude Messages API, HTTP gateway and fake) with streaming, cost ledger (memory and Postgres), tool loop, abuse defenses, `defineAssistant`, abuse suite                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 12.3 KB                                                                                                                                                                                                                                                                                                   |
| [`@tropicalhub/kit-mcp`](./packages/kit-mcp)                         | MCP server on `Bun.serve` built from the same tools: `initialize`, `tools/list`, `tools/call`, authentication, limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 3.2 KB                                                                                                                                                                                                                                                                                                    |
| [`@tropicalhub/kit-realtime`](./packages/kit-realtime)               | declared channels, per-kind authorization, a hub for `Bun.serve` fed by an outbox (LISTEN/NOTIFY), lossless resume, limits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | 4.5 KB                                                                                                                                                                                                                                                                                                    |
| [`@tropicalhub/kit-realtime-client`](./packages/kit-realtime-client) | browser and Bun client: reconnect with backoff, resume, polling fallback, per-channel typing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 2.0 KB                                                                                                                                                                                                                                                                                                    |
| [`@tropicalhub/kit-queue`](./packages/kit-queue)                     | Postgres job queue: `defineJob`, `SKIP LOCKED` claim in one statement, lease with heartbeat, backoff with jitter, a pool per queue, recurring jobs (cron or interval) without duplicates across instances, in-memory driver, conformance suite                                                                                                                                                                                                                                                                                                                                                                                        | 7.7 KB (core) + 2.9 KB (`/postgres`)                                                                                                                                                                                                                                                                      |
| [`@tropicalhub/kit-mail`](./packages/kit-mail)                       | providers (Resend over HTTP, HubSpot transactional e-mail, development SMTP, fake), `defineMailTemplate`, responsive layout with a text twin, suppression, unsubscribe and queue delivery that wipes the payload                                                                                                                                                                                                                                                                                                                                                                                                                      | 6.9 KB (core) + 2.0 KB (`/queue`)                                                                                                                                                                                                                                                                         |
| [`@tropicalhub/kit-workflow`](./packages/kit-workflow)               | declarative agentic workflows: `agent`, `action`, `gate` and `check` stages in a fixed order, state rebuilt by a reducer over an append-only log (memory and Postgres), human gates with typed requests and decisions (message preview, choice, critical action with a mandatory recommendation), agent outcomes (`resolved`, `needs_decision`, `blocked_external`), budgets, bounded retries ending in a person, idempotent external signals, run owner, version pinning (`changeVersion`), queue execution, a transcript of each run (content of every model call and tool run, scoped and redacted, for evals), conformance suites | 17.8 KB (core) + 1.4 KB (`/postgres`) + 1.0 KB (`/queue`)                                                                                                                                                                                                                                                 |
| [`@tropicalhub/kit-eval`](./packages/kit-eval)                       | declarative evals for agent steps: cases from run transcripts, a runner that repeats one step with its context locked, a fixed train and held-out split, checklist and closed-value graders with a stable judge, JSONL reports, and a hillclimb loop that only proposes a change                                                                                                                                                                                                                                                                                                                                                      | 9.3 KB                                                                                                                                                                                                                                                                                                    |
| [`@tropicalhub/kit-auth`](./packages/kit-auth)                       | login and sessions: e-mailed one-time codes, argon2id passwords, revocable sessions, request limits, `Bun.serve` routes, browser client and React hooks, memory and Postgres stores, conformance suite                                                                                                                                                                                                                                                                                                                                                                                                                                | <!-- bench:size.sizes.kit-auth.gzipBytes /1000 -->8.7 KB (core) + <!-- bench:size.sizes.kit-auth/postgres.gzipBytes /1000 -->1.8 KB (`/postgres`) + <!-- bench:size.sizes.kit-auth/http.gzipBytes /1000 -->3.1 KB (`/http`) + <!-- bench:size.sizes.kit-auth/client.gzipBytes /1000 -->2.5 KB (`/client`) |
| [`@tropicalhub/kit-access`](./packages/kit-access)                   | roles and permissions: permissions declared in code, roles edited by people, given everywhere or inside one scope, no escalation, always one active owner, history, memory and Postgres stores, conformance suite, the same decision in the browser                                                                                                                                                                                                                                                                                                                                                                                   | <!-- bench:size.sizes.kit-access.gzipBytes /1000 -->3.7 KB (core) + <!-- bench:size.sizes.kit-access/postgres.gzipBytes /1000 -->1.9 KB (`/postgres`) + <!-- bench:size.sizes.kit-access/policy.gzipBytes /1000 -->0.9 KB (`/policy`)                                                                     |
| [`@tropicalhub/kit-audit`](./packages/kit-audit)                     | audit of what people do on a screen and what the server answers: session recorder for the browser, React, Solid, Node and Next.js, redaction, device health, HubSpot, file and OpenTelemetry destinations, and the `th-audit` command                                                                                                                                                                                                                                                                                                                                                                                                 | <!-- bench:size.sizes.kit-audit/browser.gzipBytes /1000 -->10.7 KB (`/browser`) + <!-- bench:size.sizes.kit-audit/hubspot.gzipBytes /1000 -->13.1 KB (`/hubspot`)                                                                                                                                         |
| [`@tropicalhub/kit-upload`](./packages/kit-upload)                   | uploads from end to end: one declaration per kind of file, resumable transfers (tus 1.0), a folder or S3 behind one interface, straight from the browser to S3, client with queue, progress, pause and retry, React hooks, type read from the bytes, safe downloads with ranges, photos and logos made ready to show (optional, with `sharp`), conformance suites                                                                                                                                                                                                                                                                                                                                   | <!-- bench:size.sizes.kit-upload.gzipBytes /1000 -->9.4 KB (core) + <!-- bench:size.sizes.kit-upload/s3.gzipBytes /1000 -->3.3 KB (`/s3`) + <!-- bench:size.sizes.kit-upload/client.gzipBytes /1000 -->7.6 KB (`/client`) + <!-- bench:size.sizes.kit-upload/react.gzipBytes /1000 -->3.0 KB (`/react`)   |
| [`@tropicalhub/kit-drafts`](./packages/kit-drafts)                   | nothing a person types is lost: drafts in the browser (IndexedDB) and in the account, the newer one wins, a send without connection waits in a queue that goes once and survives a reload, a choice field by field when the record changed, Bun routes with Postgres, React hooks, fakes and conformance suites                                                                                                                                                                                                                                                                                                                       | <!-- bench:size.sizes.kit-drafts/browser.gzipBytes /1000 -->5.6 KB (`/browser`) + <!-- bench:size.sizes.kit-drafts/react.gzipBytes /1000 -->3.2 KB (`/react`)                                                                                                                                             |
| [`@tropicalhub/kit-hubspot`](./packages/kit-hubspot)                 | server-side HubSpot CRM over the date-versioned REST API: one operation contract, typed errors, retries that never repeat an unconfirmed write, webhook signature v3, fake portal, conformance suite, and a `check` command that lists legacy API paths with their replacement                                                                                                                                                                                                                                                                                                                                                        | 9.6 KB                                                                                                                                                                                                                                                                                                    |
| [`@tropicalhub/kit-acceptance`](./packages/kit-acceptance)           | declarative acceptance packages for any demand origin: parser, prepared checks and links, dynamic sections, configurable notes, per-preview access codes, directory loader, Postgres store with history and approval tied to a version, HubSpot record store, signed pass for a signed-in reviewer, memory fake, conformance suites                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | <!-- bench:size.sizes.kit-acceptance.gzipBytes /1000 -->5.6 KB (core) + <!-- bench:size.sizes.kit-acceptance/access.gzipBytes /1000 -->1.6 KB (`/access`) + <!-- bench:size.sizes.kit-acceptance/hubspot.gzipBytes /1000 -->1.8 KB (`/hubspot`) + <!-- bench:size.sizes.kit-acceptance/postgres.gzipBytes /1000 -->1.8 KB (`/postgres`)                                                                                                                                               |
| [`@tropicalhub/kit-slack`](./packages/kit-slack)                     | Slack for server code that listens and answers for people: one connection per person and workspace, declared listening over Socket Mode, an audience on every message so nobody receives a conversation they are not in, backfill that says when it was cut, sends that never repeat an unconfirmed write, fake Slack, conformance suite, AI tools                                                                                                                                                                                                                                                                                    |
| [`@tropicalhub/kit-react`](./packages/kit-react)                     | `RealtimeProvider`, `useChannel`, `useRealtimeStatus`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 0.5 KB                                                                                                                                                                                                                                                                                                    |

## Declare an assistant

```ts
import { defineAssistant } from "@tropicalhub/kit-ai";
import { checkStock } from "./stock-tool";

export const stockHelper = defineAssistant<{ reply: string }>({
  key: "stock-helper",
  schemaName: "stock_reply",
  instructions: "You are a concise helper for a tool shop. Use the tool to answer.",
  scopeRules: ["Only talk about stock."],
  audience: "public",
  tools: [{ tool: checkStock }],
  output: { schema: replySchema, validate: parseReply, forbidLinks: true },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000,
    scopeCeilingUsdMicros: 500_000,
    subjectHourlyLimit: 20,
    subjectDailyLimit: 100,
  },
});
```

Persona, cost limits and scope are data; the loop, the cost reservation, the defense against instructions coming from the user and the leak check belong to the kit. Test with `runAbuseSuite` (`@tropicalhub/kit-ai/testing`).

## Declare a channel

```ts
import { createChannelRegistry, defineChannel } from "@tropicalhub/kit-realtime";
import { defineChannelFormat } from "@tropicalhub/kit-realtime/protocol";

export const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});

export const channels = createChannelRegistry([
  defineChannel(orderFormat, { by: "token", exists: (key) => isKnownOrder(key) }),
]);
```

The hub is never edited. The client receives a typed `order.shipped` (`subscribeTo`), and `runChannelAuthorizationMatrix` tests who may or may not subscribe.

## Declare a job and an e-mail

```ts
import { createWorker, defineJob, defineRecurring } from "@tropicalhub/kit-queue";
import { createPostgresDriver, enqueueJob, fromBunSql } from "@tropicalhub/kit-queue/postgres";
import { createResendProvider, defineMailTemplate, mailLayout } from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";

export const chargeCard = defineJob({
  kind: "card.charge",
  queue: "external",
  schema: parseCharge, // attempts: 1 (default): never repeated on its own
  handler: async ({ payload, signal }) => gateway.charge(payload, { signal }),
});
const receipt = defineMailTemplate({
  key: "receipt",
  subject: "Your receipt",
  requiredProps: ["link"],
  render: ({ link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      blocks: [{ type: "button", label: "View receipt", url: link }],
    }),
});
const mailer = createMailer({
  provider: createResendProvider({ apiKey }),
  from: "Shop <no-reply@example.com>",
  templates: [receipt],
});

await sql.begin(async (tx) => {
  /* your change */ await enqueueJob(fromBunSql(tx), chargeCard, { orderId });
});
await createWorker({
  driver: createPostgresDriver({ url }),
  jobs: [chargeCard, mailer.job],
  queues: { default: 4, external: 2, mail: 4 }, // one loop and one pool per queue
  recurring: [
    defineRecurring({
      name: "nightly",
      job: cleanup,
      cron: "0 3 * * *",
      timeZone: "America/Sao_Paulo",
      payload: {},
    }),
  ],
}).start();
```

The job is born in the transaction of the change; the worker claims in batches with `SKIP LOCKED`, renews the lease, backs off with jitter and releases what is left on shutdown. An e-mail is a job: sensitive props (a reset link) are wiped when it is sent. Tests: `createMemoryQueue`, `createFakeClock`, `createFakeMailProvider` e `runQueueConformance`.

**E-mail providers: start with Resend, move to HubSpot when the customer buys the add-on.** Swapping `createResendProvider({ apiKey })` for `createHubspotTransactionalProvider({ accessToken, emailIds: { receipt: 4126643121 } })` is the only change: templates, queue, suppression, unsubscribe and the app code stay the same. HubSpot sends a transactional e-mail already published in the portal (subscription type "Transactional", created only in the UI, with the `transactional-email` scope), so the bridge is a map from template key to e-mail id, with props written as `{{ custom.name }}`; `createMailer` refuses at boot a template without an id. The difference is the layout: in mapped mode the look is the HubSpot template; in `envelopeEmailId` mode a single HubSpot e-mail receives the subject and body the kit already rendered. Attachments are not accepted (a clear permanent error), `tags` and headers do not exist, several recipients become one send each, and the idempotency key becomes the `sendId`. Step by step and limits in the `kit-mail` README.

## Declare a workflow with a human gate

```ts
import {
  actionStage,
  agentStage,
  createWorkflowEngine,
  defineWorkflow,
  gateStage,
} from "@tropicalhub/kit-workflow";

const noteFlow = defineWorkflow({
  key: "note_flow",
  stages: [
    agentStage({
      name: "draft",
      system: "Write a note.",
      input: { schema: parseInput, build },
      output: { schema: parseNote },
    }),
    gateStage({
      name: "review",
      reviews: "draft",
      decisions: {
        approve: { to: "continue" },
        request_changes: { goto: "draft", feedback: "instruction" },
      },
    }),
    actionStage({ name: "send", requires: "review", perform: sendNote }),
  ],
});
```

The model sees only the input package the stage builds; the gate pauses at no cost; the action runs only after the approval (the reducer and the executor each check it on their own); state is always `reduceEvents(log)`. Gates take typed requests and decisions (`messagePreviewGate`, `choiceGate`, `criticalActionGate`), and a run has signals, an owner and a pinned version. Tests: `runWorkflowConformance` and `runEventStoreConformance`. Details in the [`kit-workflow` README](./packages/kit-workflow/README.md).

## MCP from the same tool

```ts
import { createToolRegistry } from "@tropicalhub/kit-tools";
import { serveMcp } from "@tropicalhub/kit-mcp";

serveMcp({
  name: "stock-server",
  version: "0.1.0",
  registry: createToolRegistry([checkStock, myOrders]), // the same objects as the assistant
  authenticate: (request) => sessionOf(request), // { principal } or null
});
```

The same refusal and the same answer through both doors (parity test in `examples/`).

## How the pieces fit

```mermaid
flowchart LR
  T[defineTool] --> AI[kit-ai: assistant]
  T --> MCP[kit-mcp: MCP server]
  AI -- reply --> OUT[(outbox Postgres)]
  OUT -- LISTEN/NOTIFY --> HUB[kit-realtime: hub]
  HUB -- one native publish --> CL[kit-realtime-client]
  CL --> RE[kit-react]
  Q[kit-queue: worker] --> ML[kit-mail: Mailer]
  Q --> WF[kit-workflow: steps]
  AI --> WF
  Q -- typed outcome --> OUT
```

Details and the sequence diagram in `docs/architecture.md`.

## Install

```bash
bun add @tropicalhub/kit-tools @tropicalhub/kit-ai @tropicalhub/kit-realtime @tropicalhub/kit-queue @tropicalhub/kit-mail @tropicalhub/kit-workflow @tropicalhub/kit-auth @tropicalhub/kit-access @tropicalhub/kit-upload @tropicalhub/kit-drafts @tropicalhub/kit-hubspot @tropicalhub/kit-acceptance @tropicalhub/kit-audit
```

Every package is independent: install only the ones you use. SQL migrations ship inside the packages: `sql/ai-ledger.sql`, `sql/realtime-outbox.sql`, `sql/queue.sql`, `sql/workflow-events.sql`, `sql/auth.sql` and `sql/access.sql`.

## Skills for coding agents

Every package except the installer ships an agent skill (`tropicalhub-kit-tools`, `tropicalhub-kit-ai`, `tropicalhub-kit-queue`, `tropicalhub-kit-workflow`, and so on). Install the skills of every `@tropicalhub` package found in your `node_modules`:

```bash
bunx @tropicalhub/skills install
```

## Skills of the Tropical Hub team

Besides the guide of each package, this repository is a Claude Code plugin marketplace with the way the team works: screens, tests, HubSpot, tickets, messages, infrastructure. The skills are in English, for the agents to read, and live in [`plugins/`](./plugins).

| Plugin      | For whom                                                        | Where to turn it on   |
| ----------- | --------------------------------------------------------------- | --------------------- |
| `th`        | everybody who works on a project: skills, agents, rules, hooks  | in each project       |
| `th-routine` | who runs projects: Productive, deadlines, minutes, weekly Canva | only on your computer |

**Turn it on in a project**, once (needs `git` and `jq`):

```bash
curl -fsSL https://raw.githubusercontent.com/TropicalHubTech/th-kit/main/plugins/enable.sh | bash
```

Commit what it writes in `.agents`, `.claude`, `.codex`, `.grok` and `AGENTS.md`. From then on, whoever clones the project has the same skills in Claude Code, Codex and Grok, and in Claude Code cloud sessions, installing nothing. The three ask to trust the folder on the first run, and need it: Grok for everything, Codex for the descriptions of the skills, Claude Code for the hooks. Grok does not run the hook that tests on edit, and Codex runs none. In the cloud, threads of a Claude project get skills, agents and rules, but no hooks.

The files are copies: leave `.agents`, `.claude` and `.grok` out of the formatter and the linter of the project. A skill, or an agent, that the project already had under the same name is kept.

**Improve a skill** with a pull request here, never in the copy: the update refuses to run over an edited one. After the merge, the projects update themselves: the block that the installer writes in `AGENTS.md` tells the agent to run this at the start of each piece of work, in a commit of its own, and the other developers get it with `git pull`. It works the same in Claude Code, Codex, Grok and cloud threads. By hand:

```bash
bash .agents/th/update.sh
```

`th` also installs as a plugin (`claude plugin install th@tropicalhub`), for work outside these projects. Do not turn both on in one project: every skill would show up twice.

## ⚡ Performance

Plain Bun, measured, with the numbers checked against the benchmark output in CI.

| What                                                  | Measured                                                                                                                                                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Realtime hub, deliveries per second to 2,000 sockets  | <!-- bench:results[mode=hub,sockets=2000,events=500].deliveriesPerSecond -->1,641,944 (per-socket loop: <!-- bench:results[mode=naive,sockets=2000,events=500].deliveriesPerSecond -->125,912) |
| Queue on Postgres 17, jobs per second with 16 workers | <!-- bench:queue.rows[workers=16].jobsPerSecond -->7,213                                                                                                                                       |
| Workflow, run created to step started, p50            | <!-- bench:workflow.wake.wakeP50Ms -->4.9 ms                                                                                                                                                   |
| AI tool loop, overhead per tool step                  | <!-- bench:ai.loop.overheadPerStepMicros -->0.84 µs                                                                                                                                            |
| MCP `tools/call`, requests per second on one process  | <!-- bench:mcp.callPublic.requestsPerSecond -->42,025                                                                                                                                          |

Each package README has its own table and limits. Sizes have budgets that break CI.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench` in the repository. Method and limitations: [docs/performance.md](docs/performance.md).

## Versioning and maintenance

Versions are managed with changesets (`bunx changeset`); see `.changeset/README.md`. Fix things here, never work around them in the consuming project: `docs/improvement-loop.md`.

## For agents

Every package ships `AGENTS.md` (guide), `llms.txt` and an agent skill; the root ships `llms.txt` and `llms-full.txt`, generated from the code (`bun run docs:agents`).

## Development

```bash
bun install
bun run verify   # types, lint, format, genericity, docs, tests with Postgres, size
bun run bench    # manual benchmark (hub and AI)
bun run bench:queue  # queue benchmark (disposable Postgres container)
```

Postgres tests use Docker (`postgres:17-alpine`) or `TEST_DATABASE_URL`.

## License

[MIT](./LICENSE).
