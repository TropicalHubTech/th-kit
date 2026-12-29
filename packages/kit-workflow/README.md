<div align="center">

# 🧭 @tropicalhub/kit-workflow

**Declarative agentic workflows for Bun. Declare the stages, let people approve what matters, and resume from the log.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-workflow?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-workflow)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-workflow?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-workflow)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-workflow)
[![zero third-party dependencies](https://img.shields.io/badge/third--party%20deps-0-brightgreen?style=flat-square)](https://www.npmjs.com/package/@tropicalhub/kit-workflow)

</div>

---

## ✨ Why

- 🧾 **Declarative.** A workflow is one `defineWorkflow` call with stages in a fixed order: `agent`, `action`, `gate` and `check`. Another workflow is another declaration, and nothing in the kit gets edited.
- 🔢 **Order is data.** The code decides the next stage. No model picks or reorders one, and it can only jump forward where you declared a `skip`; the only way back is a rework path you declared.
- 🗃️ **State is a replay.** A run is an append-only event log, and its state is always `reduceEvents(workflow, log)`. Restart the process and the run continues exactly where it stopped.
- 🙋 **Human gates with typed requests.** A gate pauses at no cost, shows the person a typed request (a message preview, a choice between options, a critical action) and records a typed decision.
- 🧭 **The recommendation rule.** With `requireRecommendation`, a request whose author does not recommend approving never reaches a person: the run takes a declared way out and the reason goes to the log.
- 🤖 **Agent outcomes instead of faked answers.** An agent stage ends `resolved`, `needs_decision` (a typed question for a person) or `blocked_external` (what was tried and the exact question).
- 💸 **Budgets and bounded retries.** Money in integer micro-dollars, per run and per stage. A failing stage retries a bounded number of times, then lands on a person with the whole history, state preserved.
- 📨 **External signals, once.** A reply or a webhook is logged once per key and can only send the run back, never skip a stage or an approval.
- 👤 **Run owner and pinned versions.** `assign` gives a run an owner with a race-safe claim; `changeVersion` moves a paused run to another version of its rules only by an explicit, logged act.
- 🔒 **Safe by construction.** An action runs only behind its gate's approval, checked twice (the reducer and the executor), and the model sees only the typed package a stage builds.
- 🗄️ **Postgres and queue adapters.** An event store with optimistic concurrency and an immutable table, and a [kit-queue](https://www.npmjs.com/package/@tropicalhub/kit-queue) adapter that runs one job per step.
- 🧪 **Test without a database.** A fake model, an in-memory store and conformance suites for any store you write.
- 🪶 **No third-party dependencies.** Only Bun and the sibling kit packages.

## ⚡ Performance

A step starts <!-- bench:workflow.wake.wakeP50Ms -->4.9 ms (p50) after the run is created, through Postgres `LISTEN/NOTIFY`, and the reducer rebuilds a 10,000-event run in <!-- bench:workflow.reducer.signals.e10000.ms -->4.9 ms.

| What                                                           | Measured                                                                                                                                                                                                   |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run created to step started, p50 / p99                         | <!-- bench:workflow.wake.wakeP50Ms -->4.9 ms / <!-- bench:workflow.wake.wakeP99Ms -->8.6 ms                                                                                                                |
| Engine overhead per step, in-memory store: check / mixed agent | <!-- bench:workflow.engine.memory.checksStepMicros -->31.4 µs / <!-- bench:workflow.engine.memory.agentsStepMicros -->44.1 µs                                                                              |
| Same step on the Postgres store                                | <!-- bench:workflow.engine.postgres.checksStepMs -->2.4 ms (mostly the commits)                                                                                                                            |
| Memory per run paused at a gate (in-memory store)              | <!-- bench:workflow.memory.bytesPerPausedRun -->1,130 bytes                                                                                                                                                |
| Size, core / `/postgres` / `/queue` (gzip)                     | <!-- bench:size.sizes.kit-workflow.gzipBytes /1000 -->17.8 KB / <!-- bench:size.sizes.kit-workflow/postgres.gzipBytes /1000 -->1.5 KB / <!-- bench:size.sizes.kit-workflow/queue.gzipBytes /1000 -->1.2 KB |

The model is a fake that answers instantly: these are the engine's own costs. A run whose worker is killed resumes about one lease later, because the lease has to expire first. Sibling kit packages are not counted in the sizes.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench:workflow` in the repository. Method and limitations: [docs/performance.md](https://github.com/TropicalHubTech/th-kit/blob/main/docs/performance.md).

## 📦 Install

```bash
bun add @tropicalhub/kit-workflow @tropicalhub/kit-ai
```

```bash
npm install @tropicalhub/kit-workflow @tropicalhub/kit-ai
pnpm add @tropicalhub/kit-workflow @tropicalhub/kit-ai
```

> 🧰 Run on Bun. [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai) provides the model provider (a gateway one in production, a fake in tests), the pricing table and the cost ledger. The Postgres store uses Bun's built-in SQL client, and `/queue` needs [`@tropicalhub/kit-queue`](https://www.npmjs.com/package/@tropicalhub/kit-queue).

For Postgres, apply the migration once at boot (it is idempotent):

```ts
import { fromBunSql, migrateWorkflowEvents } from "@tropicalhub/kit-workflow/postgres";

await migrateWorkflowEvents(fromBunSql(sql)); // or: psql "$DATABASE_URL" -f node_modules/@tropicalhub/kit-workflow/sql/workflow-events.sql
```

## 🚀 Quick start

A model drafts a note, a person approves, edits or asks for changes, and only then does the action run. This example uses the fake provider and the in-memory store, so it runs anywhere with no database and no API key:

```ts
import { createFakeProvider } from "@tropicalhub/kit-ai";
import {
  actionStage,
  agentStage,
  createMemoryEventStore,
  createWorkflowEngine,
  defineWorkflow,
  gateStage,
} from "@tropicalhub/kit-workflow";

interface Request {
  topic: string;
}

const noteFlow = defineWorkflow<Request>({
  key: "note_flow",
  policy: { maxStageAttempts: 2, budgets: { runUsdMicros: 50_000 } },
  stages: [
    agentStage({
      name: "draft",
      system: "Write a short note about the topic.",
      // The model sees only what `build` returns, checked by `schema`.
      input: {
        schema: (value) => value as { topic: string; instruction?: string },
        build: ({ state }) => ({
          topic: state.input.topic,
          ...(state.feedback.draft ? { instruction: state.feedback.draft.text } : {}),
        }),
      },
      output: {
        schema: (value) => {
          const { text } = value as { text?: unknown };
          if (typeof text !== "string") throw new Error("text is required");
          return { text };
        },
      },
      checks: ({ text }) =>
        text.length > 280 ? [{ rule: "too_long", detail: "Keep it under 280 characters." }] : [],
    }),
    gateStage({
      name: "review",
      reviews: "draft",
      decisions: {
        approve: { to: "continue" },
        edit: { to: "continue" },
        request_changes: { goto: "draft", feedback: "instruction" },
        reject: { discard: true },
      },
    }),
    actionStage({
      name: "send",
      requires: "review",
      perform: async ({ state, idempotencyKey }) => {
        const { text } = state.approved.review as { text: string }; // send idempotencyKey along with it
        console.log("sending:", text);
        return { action: "send_note", result: { delivered: true } };
      },
    }),
  ],
});

const engine = createWorkflowEngine({
  workflow: noteFlow,
  store: createMemoryEventStore(),
  provider: createFakeProvider({ respond: () => ({ text: "A short note." }) }),
});

const waiting = await engine.start({ runId: "note-1", input: { topic: "launch" } });
console.log(waiting.status, waiting.currentStage); // waiting_gate review: the action has not run

const done = await engine.decide("note-1", "review", { decision: "approve", decidedBy: "editor" });
console.log(done.status); // done: the action ran only now
```

The same declaration is in [`examples/approval-flow.ts`](https://github.com/TropicalHubTech/th-kit/blob/main/examples/approval-flow.ts), and the repository tests it.

In production, swap the fake for the gateway provider and the memory store for Postgres:

```ts
import { createGatewayProvider } from "@tropicalhub/kit-ai";
import { createPostgresEventStore, fromBunSql } from "@tropicalhub/kit-workflow/postgres";

const engine = createWorkflowEngine({
  workflow: noteFlow,
  store: createPostgresEventStore(fromBunSql(sql)),
  provider: createGatewayProvider({
    apiKey: process.env.AI_GATEWAY_KEY!,
    url: "https://gateway.example.com/v1/chat/completions", // any OpenAI-dialect endpoint
    defaultModel: "vendor/model",
  }),
  models: { draft: "vendor/other-model" }, // optional: a model per agent stage, or one string for all
});
```

## 🧱 Stages

Stages run in the order you declare them. The engine writes only validated events, and the state is a pure function of the log.

| Stage         | What it does                                                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agentStage`  | One model step with a typed input package, a typed output, optional `checks`, `enrich` and `tools`. A failed attempt feeds the next one (`state.lastViolations`). |
| `checkStage`  | A deterministic check with no model. A violation counts as an attempt of the stage.                                                                               |
| `gateStage`   | A pause for a person. Its `decisions` map a decision name to `to: "continue"`, `goto` (a rework path, going back only) or `discard`.                              |
| `actionStage` | The one external write. It `requires` a gate and logs its result before completing. At least once: `perform` gets a stable `idempotencyKey`.                      |

An agent stage may declare one forward jump, for work the run turns out not to need: `skip: { to: "reply", when: (output, state) => output.isQuick }`. `to` is a later agent, check or gate stage; the stages in between do not run. `when` is synchronous, returns a boolean and reads the checked output of the model before `enrich`, so a failing one has no side effect to lose. When the jump depends on a value only `enrich` knows (whether the customer's code can be reached, what the tests said), declare `whenEnriched: (output, state) => boolean` instead: the same rules, asked after `enrich`, reading what it returned (typed `unknown`). One skip declares one of the two. Either way, anything but a boolean (a promise, a throw) sends the run to a person without another model call; with `whenEnriched`, the action `enrich` reported stays in the log, marked `isLate`, so it stands for nothing, and the intervention names it (cause `not_retryable`): `resume` runs the stage again, `enrich` included, as a rework or a reopen does: the later run must replace what the earlier one left (the same branch or draft, updated), since a key that turns the second call into a no-op would drop the newer content. `defineWorkflow` refuses whatever the model may not jump over: a gate or action in between must depend on a stage in between (so a gate without `reviews` cannot be there), nothing outside (a gate target included) may depend on one, and a rework or reopen may not enter halfway (the first jumped stage is fine). Check stages in between simply do not run: put one that must always run outside. A jump clears outputs and approvals an earlier pass left in the jumped stages (an action that ran stays). The jump is written in the log (`stage_completed.skippedTo`): replay follows it, even after the declared skip changes, and never asks the predicate again. A jump onto a gate replays only while that gate reviews nothing it passed over, so do not point its `reviews` at a jumped stage while such logs exist.

The model sees only what the stage's `input.build` returns, validated by `input.schema`. A field outside the schema fails the attempt before the model is called, so a run's other data (other customers, other stages) cannot leak into a prompt.

## 🙋 Gates, typed requests and decisions

A gate can declare a typed **request** (what the person is shown, validated and stored in the log) and a typed **decision** (validated against that request). The kit ships three kinds with no domain vocabulary:

```ts
import { choiceGate, criticalActionGate, messagePreviewGate } from "@tropicalhub/kit-workflow";

// (a) A text that goes out exactly as shown. approve, edit (replacement text checked by validateEdit), request_changes, reject.
messagePreviewGate({
  name: "preview",
  reviews: "draft",
  reworkTo: "draft",
  build: ({ state }) => ({
    kind: "message_preview",
    text: (state.outputs.draft as { text: string }).text,
    recipient: "team",
  }),
});

// (b) Two or three options with consequences, exactly one recommended. choose validates the ids against the request.
choiceGate({
  name: "route",
  build: () => ({
    kind: "choice",
    question: "How should we proceed?",
    options: [
      {
        id: "retry",
        label: "Retry",
        consequences: "Costs one more model call.",
        recommended: true,
      },
      { id: "escalate", label: "Escalate", consequences: "A person takes over." },
    ],
  }),
});

// (c) An action that is hard to undo, with a mandatory recommendation.
criticalActionGate({
  name: "confirm_delete",
  build: ({ state }) => ({
    kind: "critical_action",
    whatItDoes: "Deletes the record.",
    impact: "It cannot be restored.",
    rationale: "The record is a duplicate.",
    ifRejected: "The duplicate stays.",
    recommendation: { verdict: "approve", reason: "Both records are identical." },
  }),
  onReject: { goto: "analyze" },
  onNotRecommended: { goto: "analyze" },
});
```

### The recommendation rule

`criticalActionGate` sets `requireRecommendation`, and you can set it on any gate that has a typed request. A request whose recommendation is not `approve` never opens the gate: the engine logs `gate_bypassed` with the reason and follows `onNotRecommended`, which goes back to an earlier stage or ends the run and **never forward**. Nobody is asked to approve what the author does not recommend. A send-back counts as a rework round of that gate: past `maxReworkRounds` the run goes to `needs_intervention`, cause `rework_limit`. With no limit declared for the gate, the same happens to an automatic send-back once the gate has already sent the run back `maxStageAttempts` times (a person's decisions count in that number, and are never limited by it).

### Agent outcomes

With `outcomes`, an agent stage stops faking an output when it cannot produce one:

```ts
import { criticalActionDecisionSpec } from "@tropicalhub/kit-workflow";

agentStage({
  name: "plan",
  // ...system, input, output
  outcomes: { needsDecision: criticalActionDecisionSpec(), blockedExternal: true },
});
```

| The model answers                                                | What happens                                                                                                                            |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `{ outcome: "resolved", output }`                                | The output is validated and the stage completes.                                                                                        |
| `{ outcome: "needs_decision", request }`                         | The run waits in `waiting_decision` for `engine.answer(runId, decision)`, then the stage runs again with the answer in `state.answers`. |
| `{ outcome: "blocked_external", question, evidence, attempted }` | The run goes to the intervention queue with the question and what was tried, with no new attempt.                                       |

## 💸 Budgets, retries and intervention

```ts
defineWorkflow({
  key: "w",
  stages: [/* ... */],
  policy: {
    maxStageAttempts: 3,
    budgets: { runUsdMicros: 50_000, stageUsdMicros: 20_000 },
    maxReworkRounds: { review: 2 },
  },
});
```

- **Money** is in integer micro-dollars, priced by `@tropicalhub/kit-ai`'s pricing table. Every model call becomes a `model_called` event with model, tokens and cost.
- **Budgets** are checked against the log's spend before each call. A run past its limit stops in `paused_budget`, and `engine.resume(runId, { by, extraBudgetUsdMicros })` must add enough to go on. Pass a `ledger` (a kit-ai `CostLedger`) for a second guard that reserves and settles every call.
- **Retries are bounded.** A model failure, invalid output, refused input or failed check is one attempt of the same stage. When `maxStageAttempts` runs out the run lands in `needs_intervention` with `intervention.cause` and `intervention.history` (the attempts already made). `maxReworkRounds` limits how often a gate may send the run back, by a person or on its own.
- Resolve a stuck run with `engine.resume(runId, { by })`; its state comes only from the log.

### Actions that must not repeat

By default a failed action is retried up to `maxStageAttempts`. When a repeat could reach someone twice, say so:

```ts
actionStage({
  name: "send",
  requires: "review",
  autoRetry: false, // every failure, and any attempt that never reported, goes to a person
  perform: async ({ state, idempotencyKey }) => sendNote(state, idempotencyKey),
});
```

For a single call, throw `new ActionNotRetryableError("the send got no answer")` from `perform`. Either way the run stops in `needs_intervention` (`intervention.cause: "not_retryable"`) and only `engine.resume` runs the action again, with the same `idempotencyKey`. If the effect did happen, have `perform` find it by that key and return its result.

### What an error from `perform` says

A thrown error leaves the outcome unknown, unless its type says otherwise:

| `perform` throws          | May this attempt have run? | Automatic retry                                        | A signal asking to go back                                             |
| ------------------------- | -------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------- |
| any other error           | yes, outcome unknown       | up to `maxStageAttempts`; none with `autoRetry: false` | held: a person decides                                                 |
| `ActionNotPerformedError` | no, certainly not          | the same as any other error                            | applies on its own, unless an earlier attempt is still unaccounted for |
| `ActionNotRetryableError` | yes                        | none: a person at once                                 | held: a person decides                                                 |

```ts
perform: async ({ state, idempotencyKey }) => {
  const reply = await sendNote(state, idempotencyKey); // a lost answer throws: outcome unknown
  if (reply.rejected) throw new ActionNotPerformedError(`refused: ${reply.reason}`);
  return { action: "send", result: { id: reply.id } };
},
```

Throw `ActionNotPerformedError` only when nothing can have left: the request was never sent, or the other side answered that it did nothing. A timeout or a dropped connection after sending is not that. It speaks for its own attempt: one of unknown outcome before it keeps the signal held. It changes no retry rule: with `autoRetry: false` a signal that arrived during the call takes the run back and the run still waits in `needs_intervention` until `resume`. It changes nothing when `precheck` throws it, since `perform` was not called. In the log, a `stage_failed` of an action says `outcomeUnknown: false` when the attempt certainly did nothing and `true` when it may have.

## 📨 External signals

A signal is something that happened outside the run (a customer reply, a webhook). It is logged once per `name` and `key`, so a repeated delivery changes nothing and every new `key` is a new event. What it does comes from the declaration, never from the sender:

```ts
const flow = defineWorkflow({
  key: "support",
  stages: [/* draft, review, send ... */],
  signals: {
    customer_replied: {
      payload: parseReply,
      rules: [{ when: { stages: ["review"] }, effects: [{ attach: true }, { reopen: "draft" }] }],
    },
  },
});

const { state, duplicate } = await engine.signal("r1", {
  name: "customer_replied",
  key: "mail-123", // dedup key
  payload: { text: "Actually, make it Friday." },
});
```

| Effect                   | What it does                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `{ attach: true }`       | Keeps the signal for the next agent stage's input (`context.context`); it is consumed when that stage completes. |
| `{ reopen: "stage" }`    | Goes back to an earlier agent or check stage, clears the outputs from there and revokes the gates in between.    |
| `{ invalidate: "gate" }` | Revokes that gate's approval; the run returns to the gate and needs a fresh decision.                            |

A signal never advances the run, never skips a stage and never goes back over an action that ran (it stays in the log). While an action may have run without a logged result, a `reopen` or `invalidate` is held: it applies on its own only if no attempt can have run (`perform` was never called, or threw `ActionNotPerformedError`), and is dropped if the result is logged. Otherwise the run stops in `needs_intervention` (cause `signal_held`) and a person decides: `engine.resume(runId, { by, heldSignal: { choice: "apply", seq: state.heldRewind.seq } })` goes back (the action did not run), `choice: "dismiss"` runs it with the same idempotency key. An answer about a signal that is no longer the latest one held is refused (`HeldSignalError`). `state.heldRewind.signals` lists what is waiting. The same answer by the same person, repeated while the run is running, returns the state, writes nothing and drives nothing, so a double click starts no second call and a `resume` whose step was never enqueued can simply be called again. After `done` or `discarded` a signal is only recorded. A `reopen` during a model call keeps that call's cost and drops its answer.

Some signals are not events: your own code restates something it read (a refusal, a status) and may send it again under a new `key`. Declare those with `collapseHeldCopies: true`:

```ts
send_refused: {
  payload: parseRefusal,
  collapseHeldCopies: true,
  rules: [{ effects: [{ invalidate: "review" }] }],
},
```

While one with the same parsed payload is held, another writes nothing and returns `duplicate: true`, so a loop that resends it neither grows the log nor makes a person's answer stale; one that now asks to go further back, or would attach something new, is written. The key of a collapsed delivery is not remembered, so never set it for outside events: a second reply with the same text would vanish.

## 👤 Owner and pinned versions

```ts
// Claim a run. Of two simultaneous claims, only one wins; the other gets OwnerConflictError.
await engine.assign("r1", { to: "ana", by: "ana", expectedOwner: null });
await engine.assign("r1", { to: null, by: "ana" }); // release it

// Start a run on one version of your rules, and upgrade it only by an explicit, logged act.
await engine.start({ runId: "r2", input: { rules: "v1" }, version: "v1" });
await engine.changeVersion("r2", { version: "v2", by: "ana", inputPatch: { rules: "v2" } });
```

- `state.owner` is `string | null` and changes only through the `owner_changed` event, in any status. It never touches a stage, a status or an approval, and assigning never runs a step.
- `changeVersion` records `version_changed` (from, to, who asked) and shallow-merges `inputPatch` into the input, validated by the workflow's `input` schema before anything is written. It works only on a paused run (`waiting_gate`, `waiting_decision`, `paused_budget`, `needs_intervention`); a run with a step possibly in flight, or an ended one, throws `VersionChangeNotAllowedError`. It never runs a step.

## 👀 Observing runs

`engine.subscribe(listener)` calls the listener with every event right after it is stored (to publish it on a realtime channel, for example) and returns the function that unsubscribes. A listener that throws never breaks the run.

```ts
const unsubscribe = engine.subscribe((event) => console.log(event.type));
```

`engine.getView(runId)` returns the state and the events; `engine.listRuns()` lists the runs of the store.

## 🗄️ Stores and background execution

| Import                               | What is inside                                                                                             |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `@tropicalhub/kit-workflow`          | the engine, `defineWorkflow`, the stage and gate helpers, `reduceEvents`, `createMemoryEventStore`, errors |
| `@tropicalhub/kit-workflow/postgres` | `createPostgresEventStore`, `migrateWorkflowEvents`, `fromBunSql`                                          |
| `@tropicalhub/kit-workflow/queue`    | `createWorkflowQueue`: one kit-queue job per step                                                          |
| `@tropicalhub/kit-workflow/schedule` | `defineScheduledRun`, `scheduledWorkflow`, `scheduledAssistant`: cron/interval entries on kit-queue        |
| `@tropicalhub/kit-workflow/testing`  | `runEventStoreConformance`, `runWorkflowConformance`, `createReferenceWorkflow`                            |

The Postgres store appends in a single statement that inserts only if the log's end is exactly `expectedLastSeq` (no gaps), the `(run_id, seq)` key rejects a concurrent writer (`ConcurrencyError`), and triggers refuse UPDATE, DELETE and TRUNCATE.

To run steps in the background, build the engine with `autoAdvance: false` and drive it through the queue adapter. A paused run occupies no job:

```ts
import { createWorker } from "@tropicalhub/kit-queue";
import { createWorkflowQueue } from "@tropicalhub/kit-workflow/queue";

const engine = createWorkflowEngine({ workflow: noteFlow, store, provider, autoAdvance: false });
const workflows = createWorkflowQueue({ engine, store: driver.store });
const worker = createWorker({ driver, jobs: [...workflows.jobs], queues: { workflow: 2 } });

await workflows.start({ runId: "r1", input: { topic: "launch" } }); // records the start and enqueues the first step
await workflows.decide("r1", "review", { decision: "approve", decidedBy: "editor" });
await workflows.deliverSignal("r1", { name: "customer_replied", key: "mail-123", payload: {} });
```

Step jobs default to `attempts: 1`, because a step may pay for a model call and a repeat would be paid twice. A run whose job died comes back with `workflows.resume`. While a step's job holds its lease, no other step of that run starts on any worker: `resume`, signals and a reconciliation kick (`workflows.kick(runId, { fresh: true })`) wait or add nothing. A job that outlives `timeoutMs` or loses its lease may overlap with the next one, so keep `timeoutMs` above the longest step and rely on the idempotency key.

## ⏰ Scheduled runs

`@tropicalhub/kit-workflow/schedule` declares cron or interval entries on [`kit-queue`](https://www.npmjs.com/package/@tropicalhub/kit-queue): several processes agree on one job per tick (the recurring key is name + tick), the queue keeps the job history and the workflow event log keeps the run.

```ts
import { createRecurringScheduler, createWorker } from "@tropicalhub/kit-queue";
import { scheduledAssistant, scheduledWorkflow } from "@tropicalhub/kit-workflow/schedule";

const nightly = scheduledWorkflow(workflows, {
  name: "nightly.report",
  cron: "0 9 * * *",
  timeZone: "America/Sao_Paulo",
  input: () => ({ day: "yesterday" }), // run id defaults to `${name}:${job.id}`, so one tick starts one run
});

const digest = scheduledAssistant({
  name: "daily.digest",
  everyMs: 86_400_000,
  assistant: digestAssistant,
  provider,
  ledger,
  question: "Summarize yesterday's tickets.",
  text: (value) => value.reply,
  onResult: async ({ text }) => postToSlack(text), // awaited before the job finishes
});

const worker = createWorker({ driver, jobs: [...workflows.jobs, nightly.job, digest.job] });
const scheduler = createRecurringScheduler({
  store: queue.store,
  entries: [nightly.recurring, digest.recurring],
});
const stop = scheduler.start();
```

`defineScheduledRun({ name, cron? | everyMs?, timeZone?, queue?, attempts?, timeoutMs?, run })` is the base: `run({ job, signal })` receives the queue job record (its id makes run references/idempotency stable) and the job signal (aborted on timeout). `scheduledWorkflow` starts a run with `runId` default `${name}:${job.id}` and treats `RunAlreadyExistsError` as `{ duplicate: true }`; `scheduledAssistant` answers one question per tick with reference `schedule:${name}:${job.id}`, calls `onResult`/`onFailure`, refuses `attempts > 1` (a paid model call is never repeated on its own) and fails the job with the failure code. A missed tick is not replayed and ticks of one entry never overlap (kit-queue recurring guarantees).

**Upgrading.** Stop every process that writes the log or enqueues steps (an API that records decisions included), apply kit-queue's `sql/queue.sql`, then start all of them on the new version. No rolling update, and no rollback once the new version has written: older reducers refuse or misread its events. A log written by the previous release replays to the same state.

## 🔁 Concurrent writers and delivery

People and webhooks write to a run while its steps execute. Nothing that already happened is lost to that: model calls and external effects are written again after a conflict, marked `isLate` when somebody else had taken the run. An external effect is **at least once** (a crash can happen between the write and the log), so `perform` receives `context.idempotencyKey`, the same for every attempt of one approved execution. Decide gates with `engine.decide(runId, gate, decision, { requestSeq: state.pendingGate.seq })` so a stale screen never approves a reopened gate.

### One driver per run

Every event that hands a run to somebody else (a new attempt, a decision, an answer, a resume, a pause, a way back) moves `state.driveSeq`. An executor whose own write is no longer that one logs only what already happened (model calls, effects, as `isLate`) and stops. It reads the log right before each model call, tool, `enrich` and `perform`, and starts none once the hand-over is there. A hand-over written between that read and the call is not seen: that one call goes out, is logged, and nothing follows it.

- **Across processes, only the queue drives.** With `autoAdvance: false` and the queue adapter, `decide`, `answer`, `resume` and `deliverSignal` record and enqueue, one job per run. Calling `engine.signal` yourself under a queue records only: follow it with `queue.kick(runId)`. A repeated `deliverSignal` whose first delivery ran out of attempts is tried again. `advance`, `step` and `executeAction` run in the calling process, outside the queue: keep them for recovery and tooling.
- **`autoAdvance` (the default) is for a single process.** The caller drives from its own write. A signal drives only when it sent the run back; any other one records and returns. Recover an interrupted run with `advance`, or `resume` without `heldSignal`.
- **Engines that share a log without a queue are not coordinated.** A signal that sends a run back hands it to its sender, so a sender built with `autoAdvance: false` leaves it `running` until somebody calls `advance`. Taking over (`advance`, `step`, `executeAction`, or `resume` of a `running` run) may run beside the call a live executor already has in flight: nothing tells a live one from a dead one.

## 📝 Transcript for evals

A run can keep a **transcript**: what went into each model call and each tool, what came out, the output of every stage, how the run ended and what it cost. It is the source of eval cases (`@tropicalhub/kit-eval`) and it is not telemetry: it keeps content, spans keep timing.

```ts
const transcripts = createMemoryTranscriptStore(); // or createPostgresTranscriptStore (`/postgres`, table from `migrateWorkflowTranscript`)
const engine = createWorkflowEngine({
  workflow,
  store,
  provider,
  models,
  transcript: {
    store: transcripts,
    scope: (input) => input.accountId, // isolation: a run is read only through the scope it was written under
    context: (input) => ({ rules: input.rulesVersion }), // what you lock for the run when it starts
    redact: createRedactor({ values: vaultSecrets }), // masks secrets before anything is stored
  },
});
const transcript = await readTranscript(
  { workflow, events: store, transcripts, scopeOf: (input) => input.account },
  "acme",
  "run-1",
); // frozen, or null
await labelTranscript({ store: transcripts }, "acme", "run-1", {
  name: "message_sent",
  value: true,
}); // a later fact: a new record
```

- Nothing is stored twice: the input, the stage outputs, the gate decisions and the cost come from the event log; the transcript store holds only the model calls, the tool runs, the locked context and the labels. Content stays out of the event log on purpose, because the engine reads that log again before every model and tool call.
- Secrets never enter. Keys named like secrets and credentials shaped like those of common services are masked by default; `values` adds exact secrets you hold. The redactor never changes its input.
- A run belongs to the scope of its first write for good: another scope writes and reads nothing (`TranscriptScopeError`). The kit does not know what a scope means.
- Append-only: the Postgres table refuses `UPDATE`, `DELETE` and `TRUNCATE` at the database. A write that fails is reported to `onError` and never fails the run.
- Calls a stage makes outside its own tool loop (for example, a verifier it runs inside `enrich`) are not recorded; the transcript replays the stage's own call.
- Check a store of your own with `runTranscriptStoreConformance`.

## 🧪 Testing

`createFakeProvider` (from kit-ai) is the fake model and `createMemoryEventStore` is the fake store. Test the rules of _your_ workflow (which action sits behind which gate) with the engine and the fakes; the engine's own guarantees are proven by the conformance suites, which also check any store you write:

```ts
import { createMemoryEventStore } from "@tropicalhub/kit-workflow";
import {
  runEventStoreConformance,
  runWorkflowConformance,
} from "@tropicalhub/kit-workflow/testing";

runEventStoreConformance("my store", async () => ({ store: createMemoryEventStore() })); // replace with your store
runWorkflowConformance("my store", async () => ({ store: createMemoryEventStore() })); // the engine on your store, on a reference workflow
```

## 🛡️ What the engine guarantees

| Guarantee             | How it holds                                                                                                                                                          |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixed order           | No model chooses or reorders a stage; the one jump forward is a declared `skip`. The only way back is a declared `goto` (gates) or `reopen` / `invalidate` (signals). |
| Action after approval | The reducer refuses an action without its gate's approval (`ApprovalRequiredError`), and the executor rereads the log and checks again.                               |
| Action is not redone  | A logged result is reused; a concurrent writer never drops it. Retries after a crash carry the same idempotency key.                                                  |
| One driver per run    | On the queue, one job per run at a time; a superseded executor (`state.driveSeq` moved) starts no call and writes only what happened.                                 |
| Isolated input        | The model gets only the parsed output of the stage's `input.build`.                                                                                                   |
| Free pause            | A gate holds no process, job or timer. Any process resumes from the log.                                                                                              |
| Bounded cost          | Integer micro-dollars, checked before every call; an over-limit run stops in `paused_budget`.                                                                         |
| Bounded retries       | `maxStageAttempts` and `maxReworkRounds` end in a person, never in a loop.                                                                                            |
| Idempotent signals    | The same `name` and `key` count once, with or without a race; every new key is written (unless `collapseHeldCopies`).                                                 |
| Safe ownership        | `expectedOwner` makes a claim race-safe (`OwnerConflictError`).                                                                                                       |
| Pinned version        | A run keeps its `version` until an explicit, logged `changeVersion` on a paused run.                                                                                  |
| Immutable log         | One statement per append, optimistic concurrency, and database triggers against UPDATE, DELETE and TRUNCATE.                                                          |

Errors tell you the fix and carry a stable `code` (`approval_required`, `gate_not_open`, `decision_not_allowed`, `decision_invalid`, `budget_still_exceeded`, `concurrency_conflict`, `owner_conflict`, `unknown_signal`, and more).

## 🤝 Pairs well with

- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai) provides the model provider, pricing and the cost ledger.
- 🚦 [`@tropicalhub/kit-queue`](https://www.npmjs.com/package/@tropicalhub/kit-queue) runs one job per step in the background.
- 🛠️ [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools) declares the tools an agent stage can call.
- 📡 [`@tropicalhub/kit-realtime`](https://www.npmjs.com/package/@tropicalhub/kit-realtime) publishes `engine.subscribe` events to browsers.
- 📧 [`@tropicalhub/kit-mail`](https://www.npmjs.com/package/@tropicalhub/kit-mail) sends the e-mail an action stage decides to send.

## 🤖 For AI agents

This package ships its own agent skill, plus `llms.txt`, `llms-full.txt` and `AGENTS.md`, so coding agents (Claude Code, Cursor, Codex and others) can use it correctly. Install the skills of every `@tropicalhub` package found in your `node_modules`:

```sh
bunx @tropicalhub/skills install
```

The command copies the `skills/` folder of each installed package into your agent's skills directory. The skill for this package is `tropicalhub-kit-workflow`; it covers the mental model, how to declare a workflow step by step, common pitfalls and how to test. Without the command, point the agent at `node_modules/@tropicalhub/kit-workflow/llms-full.txt`.

MIT © Tropical Hub
