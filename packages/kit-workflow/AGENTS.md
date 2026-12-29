# @tropicalhub/kit-workflow

A declarative agentic workflow: stages in a fixed order (`agent`, `action`, `gate`, `check`), state always rebuilt by a pure reducer over an append-only event log, human gates that pause at no cost, a budget per run and per stage, bounded retries that end in human intervention with the state preserved, idempotent external signals, an in-memory and a Postgres `EventStore`, background execution through the queue and conformance suites. It knows no domain: what a ticket, a customer or an ERP is stays with the consumer.

## Declaring a workflow

```ts
const flow = defineWorkflow<Request>({
  key: "note_flow",
  policy: { maxStageAttempts: 2, budgets: { runUsdMicros: 50_000 } }, // default; `policy: (state) => ...` on the engine resolves it per run
  stages: [
    agentStage({
      name: "draft",
      system: "Write a short note.",
      input: { schema: parseInput, build: ({ state, context }) => ({ topic: state.input.topic }) }, // the model sees ONLY what build returns
      output: { schema: parseOutput, jsonSchema },
      checks: (output) => violations, // a Violation[] fails the attempt and feeds the next one (state.lastViolations)
      enrich: async (output) => ({ output }), // deterministic step after a valid output; NOT behind a gate
      tools: [lookup], // kit-tools; the kit-ai loop runs each call and the log records them one by one
    }),
    gateStage({
      name: "review",
      reviews: "draft", // the approved (or edited) output goes to state.approved.review
      decisions: {
        approve: { to: "continue" },
        edit: { to: "continue" }, // `validate` checks the edited output
        request_changes: { goto: "draft", feedback: "instruction" }, // clears the outputs of the span and keeps the instruction in state.feedback.draft
        reject: { discard: true },
      },
    }),
    actionStage({
      name: "send",
      requires: "review",
      perform: async ({ idempotencyKey }) => ({ action: "send", result: {} }), // hand the key to the external system
    }),
  ],
  signals: {
    customer_replied: {
      payload: parseReply,
      rules: [{ when: { stages: ["review"] }, effects: [{ attach: true }, { reopen: "draft" }] }],
    },
  },
});
const engine = createWorkflowEngine({
  workflow: flow,
  store: createMemoryEventStore(),
  provider,
  models: "vendor/model",
});
await engine.start({ runId: "r1", input: { topic: "x" } }); // runs until the first pause
await engine.decide("r1", "review", { decision: "approve", decidedBy: "ana" });
```

## Skipping ahead

An agent stage may declare one forward jump: `skip: { to, when }` or `skip: { to, whenEnriched }`, a predicate `(output, state) => boolean`. When it returns `true` as the stage completes, the run continues at `to` (a later agent, check or gate stage) and the stages in between do not run. The predicate is synchronous: `when` reads the checked output before `enrich` (nothing to lose when it fails), `whenEnriched` reads what `enrich` returned, for a jump that depends on a value only `enrich` knows. A throw or a non-boolean sends the run to a person without another model call; with `whenEnriched` the action `enrich` reported stays in the log, marked `isLate`, the intervention names it (cause `not_retryable`) and `resume` runs `enrich` again (as a rework does), so that effect must replace what the earlier run left, never be ignored as already done. The declaration refuses a gate or action in between that does not depend on a stage in between (a gate without `reviews` included), anything outside (a gate target included) that depends on one, and a rework or reopen into the middle (the first jumped stage is fine). Check stages in between do not run. A jump clears outputs and approvals an earlier pass left in the jumped stages; an action that ran stays. The jump is written in the log (`stage_completed.skippedTo`): replay follows the log, even after the declared skip changes, and never asks the predicate again (a jump onto a gate replays only while that gate reviews nothing it passed over); a log without it runs every stage in order.

## Typed requests and decisions

Each gate can declare the **request** (`request: { schema, build }`: what the person sees, validated and stored in `gate_opened`) and the **decision** (`decision: (value, request) => Decision`: a discriminated union validated against the request). The decisions the gate accepts are the keys of `decisions` (`approve`, `edit`, `choose`, `reject`, any name); the log keeps both request and decision. The kit ships three ready-made types, with no domain vocabulary:

- `messagePreviewGate`: the exact text that will go out, with `approve`, `edit` (replacement text, validated by `validateEdit`), `request_changes` (goes back with the instruction) and `reject`.
- `choiceGate`: 2 or 3 options with consequences, exactly one `recommended`, single selection or `multiple`; `choose` validates the ids against the request.
- `criticalActionGate`: `whatItDoes`, `impact`, `rationale`, `ifRejected` and `recommendation {verdict, reason}`. With `requireRecommendation`, a request whose recommendation is not to approve **does not open the gate**: the engine records `gate_bypassed` with the reason and continues through `onNotRecommended` (goes back to an earlier stage or ends; never forward). That send-back is a rework round of the gate, bounded by `maxReworkRounds`; with no limit declared it goes to a person once the gate has already sent the run back `maxStageAttempts` times, whoever asked for those (`rework_limit`).

## Outcomes of an agent stage

With `outcomes`, the agent answers `{ outcome: "resolved", output }`, `{ outcome: "needs_decision", request }` (a typed request; the run stays in `waiting_decision` until `engine.answer(runId, decision, { requestSeq })`, and the stage runs again with the answer in `state.answers`) or `{ outcome: "blocked_external", question, evidence, attempted }` (goes to the intervention queue with the question and what was tried, with no new attempt). Exhausting the attempts also goes to the queue, with `intervention.cause` and `intervention.history` (the attempts made). A `needs_decision` that does not recommend approving (`requireRecommendation`) is refused as an attempt, with the rule `not_recommended`, so no person is ever asked to approve it. The open question is `state.pendingDecision { stage, request, seq }`; `seq` is its identity. An answer is validated against the request (a kind the request takes: `choose` or `reject` for a choice, `approve` or `reject` for a critical action; an existing option, one only unless `multiple`, the reason of a reject), must say who answered (`decidedBy`) and is recorded with it. Pass `requestSeq` so the first answer wins: a repeat throws `DecisionAlreadyAnsweredError` (`decision_already_answered`, with `answeredBy`), a question that is not the open one (or a run that waits for nothing) `DecisionNotOpenError` (`decision_not_open`), both without writing; two workers answering at once cannot both write.

## Rules the engine guarantees (the conformance suite proves them)

- **Fixed order.** No model chooses or reorders a stage; the one jump forward is a declared `skip`. The only jumps back are the ones declared in gates (`goto`) and signals (`reopen`, `invalidate`), and only backwards.
- **Action only with approval.** Two layers: the reducer refuses `stage_started`, `action_executed` and `stage_completed` of an action without the approval of the `requires` gate (`ApprovalRequiredError`), and the executor rereads the log and checks again (`engine.executeAction`). The result goes to the log before the stage completes, and a logged result is never prechecked or performed again.
- **What happened is never lost to a concurrent writer.** A model call and an external effect are facts: on a `ConcurrencyError` the engine rereads and writes them again. If somebody else took the run meanwhile they are written with `isLate: true` (cost counts; a late result is kept unless one is already on record) and advance nothing.
- **One driver per run.** `state.driveSeq` is the `seq` of the last event that handed the run over: `stage_started`, `gate_opened`, `gate_decided`, `gate_bypassed`, `decision_requested`, `decision_answered`, `budget_exceeded`, `intervention_requested`, `resumed` and every way back (a signal's `reopen` / `invalidate`, a held one that applies). A completion, a fact, an attached or held signal and an owner change do not move it. An executor holds the value of its own last write: once it differs, it writes no outcome (completion, failure, question, intervention) and stops. It reads the log right before each model call, tool, `enrich` and `perform` and starts none once the hand-over is there; one written between that read and the call is not seen, so that call goes out, is logged and is followed by nothing. An effect it had already started is logged late, and whoever drives completes the stage from that result without performing again.
- **Who drives.** With a queue only the queue does: `decide`, `answer`, `resume` and `deliverSignal` write and enqueue, never run the run. `autoAdvance` is for a single process: the caller drives from its own write; `signal` drives only when it sent the run back; a repeated `resume` with the same `heldSignal` returns the state without driving. `advance`, `step`, `executeAction` and `resume` without `heldSignal` on a `running` run take the drive over (recovery): engines sharing a log without a queue can overlap the call a live executor has in flight.
- **At least once, with a stable key.** A crash, a lost lease or a timed-out job between the external write and the log calls `perform` again. `context.idempotencyKey` (in `precheck` and `perform`) is the same for every attempt and process of one execution, and changes on a new approval or when a rework runs a completed action again. Pass it to the external system, or look the effect up by it in `precheck` or `perform`.
- **What a thrown error says.** Any error from `perform` leaves the outcome unknown. `new ActionNotPerformedError(message)` states that this attempt certainly left nothing outside (never sent, or refused by the other side): the attempt does not count as possibly executed, so a held or later `reopen` / `invalidate` applies on its own, with no `heldSignal`. It changes no retry rule (with `autoRetry: false` it still goes to a person: a signal held during the call takes the run back and the run waits in `needs_intervention`, cause `not_retryable`), speaks only for its own attempt (an earlier one of unknown outcome keeps the signal held) and changes nothing when thrown by `precheck`. Never throw it for a timeout or a connection lost after sending. A `stage_failed` of an action carries `outcomeUnknown`: `false` when the attempt certainly did nothing, `true` when it may have (code that reads the log to judge whether something left must treat a missing value as may have).
- **Actions that must not repeat.** `perform` (or `precheck`) throws `new ActionNotRetryableError(message)` when running again on its own could repeat the effect (a send whose answer never came): no other attempt, the run goes to `needs_intervention` with cause `not_retryable`, and no held signal rewinds it. `actionStage({ ..., autoRetry: false })` does the same for every failure of `perform` and for an attempt that never reported (dead process, lost lease, log that could not be written, job retried by the queue). Only `engine.resume` runs it again, with the same `idempotencyKey`: to record an effect that did happen without repeating it, look it up by that key in `perform` and return its result. The error alone cannot cover a process that dies before reporting; declare `autoRetry: false` for that.
- **Isolated input package.** `build` assembles, `schema` checks (a field outside the list fails the attempt with `input_error`, before calling the model) and the model receives only the result of `parse`.
- **A gate pauses at no cost** and resuming comes from the log, in any process.
- **Money in integer micro-dollars** (like kit-ai). Price from the `createPricing` table of kit-ai; each call becomes a `model_called` with model, tokens and cost. Budget: checks the spend in the log before each call (`spend >= limit + extra`) and pauses in `paused_budget`; `resume` requires enough extra. `ledger` (optional) is a second lock: each call reserves and settles in the `CostLedger`; a refusal pauses with `scope: "ledger"`.
- **Bounded retry:** a model failure, invalid output, refused input or failed check is one attempt of the same stage; once exhausted (`maxStageAttempts`) comes `intervention_requested`. `maxReworkRounds` limits a gate's loops back, decided or automatic.
- **Signals:** `engine.signal(runId, { name, key, payload })` writes `signal_received`. The same `name` and `key` count once (a repeated webhook), with or without a race, and every new `key` is a new event. The effect comes from the declaration: `attach` (the context enters `context.context` of the next agent stage and is consumed when it finishes), `reopen` (goes back to an agent or check stage, clears outputs and revokes the gates of the span), `invalidate` (revokes the gate's approval and returns to it). A signal never advances, never skips a stage and never goes back over an action that ran (the signal stays in the log, and `attach` still applies). While an action may have run without a logged result (in flight, a `perform` that threw, an attempt that never reported) a `reopen` or `invalidate` is held in `state.heldRewind`, and `signal` does not drive the run. It applies on its own only when no attempt can have run: `perform` was never called (the engine rereads the log right before the call) or it threw `ActionNotPerformedError`; it is dropped when a result is logged. Only for a signal declared with `collapseHeldCopies: true` (something your own code restates and may resend under a new key, such as a refusal): a delivery with the same `name` and parsed payload as one already in `state.heldRewind.signals` writes nothing, whatever its `key`, and returns `duplicate: true` with `heldRewind.seq` unchanged, unless it now asks to go further back or would attach something new; its key is not remembered, so never set the flag for outside events. Otherwise nothing is retried: the run goes to `needs_intervention` with cause `signal_held`, and `engine.resume` requires `heldSignal: { choice, seq: state.heldRewind.seq }`: `"apply"` (a person checked that the action did not run: go back) or `"dismiss"` (run it, same idempotency key). `resume` throws `HeldSignalError` (`held_signal_pending`) without it, for any other `choice`, and when `seq` is not the latest held signal (another one arrived, or nothing is waiting anymore). The same answer by the same `by`, repeated while the run is running, is accepted, writes nothing and drives nothing (`queue.resume` then enqueues the step the first call could not). After `done` or `discarded` the signal is only recorded. A `reopen` while a model call is in flight keeps the cost of that call and drops its answer; the stage runs again with the attached context.
- **Gate decisions name their question.** `engine.decide(runId, gate, decision, { requestSeq: state.pendingGate.seq })` refuses (`GateNotOpenError`, nothing written) a gate that was left and opened again, or whose run changed version since it opened (an open question also gets a new `pendingDecision.seq`; the stored request is not rebuilt), so a stale screen cannot approve content nobody saw. A decision overtaken by an unrelated write is retried.
- **Run version:** the `version` given to `start` stays on the run. `engine.changeVersion(runId, { version, by, inputPatch })` writes `version_changed` (old version, new version, who asked) and shallow-merges `inputPatch` into the input, validated by the workflow's `input` before writing. Only valid while the run is paused (`waiting_gate`, `waiting_decision`, `paused_budget`, `needs_intervention`); with a step possibly in progress (`running`) or finished, `VersionChangeNotAllowedError`. It never executes a step.
- **Run owner:** `state.owner` (`string | null`, `null` at the start) only changes through the `owner_changed` event (`from`, `to`, `by`), accepted in any status and stage (including `done` and `discarded`) and which never touches stage, status or approvals. `engine.assign(runId, { to, by, expectedOwner? })` writes the event: `to: null` releases the owner; a `to` equal to the current owner writes nothing; an `expectedOwner` different from the current owner throws `OwnerConflictError` (`owner_conflict`, with `currentOwner`) without writing (claiming is `expectedOwner: null`, and only one of two simultaneous claims wins). It retries on `ConcurrencyError`, rereading the owner. It never executes or enqueues a step.
- **Observation:** `engine.subscribe(listener)` receives each event right after it is written (to publish on a realtime channel); a listener that throws never brings the run down.

## Transcript (for evals)

`createWorkflowEngine({ ..., transcript: { store, scope, context?, requestExtras?, redact?, onError? } })` records, per run, the locked `context` (once, at `start`), every model call (`exchange`: the request as sent, the answer, tokens, cost) and every tool run (`tool_run`: input, outcome, output) of the agent stages. `readTranscript({ workflow, events, transcripts, scopeOf }, scope, runId)` joins that with the event log (input, stage outputs, gate decisions, cost, how it ended) into one frozen `Transcript`, or `null` when the run is not in that scope. `labelTranscript` adds a later fact (a new record, never an edit).

- Two records, nothing twice: the log has the input, outputs, decisions and cost; the `TranscriptStore` has the content. Never put prompts in the event log: the engine reloads it before every model and tool call.
- `scope(input)` is an opaque isolation key that must never change for a run; a run is read and written only through its first scope.
- `requestExtras(state, stage)` merges fields your provider adds outside the loop (an effort level) into the recorded request, so a replay sends the same.
- Everything passes the redactor first (`createRedactor`: text under secret-like keys, credential shapes and `"password": "x"` pairs inside text by default, `values` for exact secrets; numbers and schema property names are not masked). Never record around it.
- Pass the same `scope` function as `scopeOf` when reading: a run is then read only if its input says it belongs to the scope, whoever claimed its record first.
- Exchanges are keyed by the `seq` of the `stage_started` event, because the attempt number comes back after a rework.
- A stage's calls outside its tool loop (an `enrich` that asks a model) are not recorded. A transcript write that fails goes to `onError` and never fails the run.
- Postgres: `migrateWorkflowTranscript(db)` then `createPostgresTranscriptStore(db)` (`@tropicalhub/kit-workflow/postgres`); the table is append-only at the database. Test a store with `runTranscriptStoreConformance`.

## Storage

`createMemoryEventStore()` for tests and development. `createPostgresEventStore(fromBunSql(sql))` (`@tropicalhub/kit-workflow/postgres`) with `migrateWorkflowEvents(db)` at boot (idempotent SQL in `sql/workflow-events.sql`): the write is a single command that only inserts if the tail of the log is exactly `expectedLastSeq` (no gap), the `(run_id, seq)` key blocks a concurrent writer (SQLSTATE 23505 in `errno`) and triggers refuse UPDATE, DELETE and TRUNCATE. Optimistic concurrency: `ConcurrencyError`.

## In the background (`@tropicalhub/kit-workflow/queue`)

Create the engine with `autoAdvance: false` and use `createWorkflowQueue({ engine, store })`: one job per step (`workflow.<key>.step`); `start`, `decide`, `answer`, `resume` and `deliverSignal` write the event and enqueue the next step; a paused run does not occupy a job. After a direct `engine.signal` under a queue, call `queue.kick(runId)`: it records and drives nothing. `attempts: 1` by default (a step may pay for a model call); a run whose job died comes back with `queue.resume`.

**One step of a run at a time, while its job holds its lease.** Step jobs carry a kit-queue `concurrencyKey` per run: a signal or a resume that arrives while a step runs queues at most one more, which waits. `queue.kick(runId)` adds nothing while a step is already waiting; `queue.kick(runId, { fresh: true })` is the recovery kick for reconciliation (and what `resume` does on a `running` run): it adds nothing while a step waits or runs, so a job that waits long in the queue never gets a twin. A dead worker holds the run until the lease sweep; with `attempts > 1` the sweep requeues the step, with `attempts: 1` the job dies and the next recovery kick enqueues another. The protection follows the job's lease: set `timeoutMs` above the longest step (a step that outlives it keeps running while the key is free). Direct `engine.advance`, `step` and `executeAction` calls bypass the queue: they take the drive over, so the job's executor stops, but a call it already has in flight can overlap; keep them for recovery and tooling. The queue table needs the current `sql/queue.sql` of kit-queue. `queue.answer(runId, requestSeq, decision)` answers an agent's question (`state.pendingDecision.seq`) through the same rules as `engine.answer`, then enqueues the next step: a consumer that only enqueues needs nothing else. A repeated answer is refused with `DecisionAlreadyAnsweredError` but still enqueues the step if the first caller died between writing and enqueueing, and any worker, with its own engine over the same log, can run it. `queue.decide` takes the same `requestSeq` as `engine.decide`.

## Scheduled runs (`/schedule`)

`defineScheduledRun({ name, cron? | everyMs?, timeZone?, queue?, attempts?, timeoutMs?, run })` wraps a kit-queue `defineJob` + `defineRecurring` (kind `schedule.${name}`, empty payload schema, handler receives `{ job, signal }`) and returns `{ name, schedule, job, recurring }`; register `job` in the worker and `recurring` in `createRecurringScheduler`. `scheduledWorkflow(workflowQueue, { ...spec, input, runId?, version? })` starts a run per tick with default run id `${name}:${job.id}`, swallowing `RunAlreadyExistsError` as `{ duplicate: true }`. `scheduledAssistant({ ...spec, assistant, provider, ledger, pricing?, question, context?, text?, onResult?, onFailure? })` answers once per tick with reference `schedule:${name}:${job.id}` and signal from the job, calls `onResult`/`onFailure`, refuses `attempts > 1`, and throws the failure code when the answer fails. History is the kit-queue job history plus the workflow event log; missed ticks are not replayed.

## Testing

```ts
import {
  runEventStoreConformance,
  runWorkflowConformance,
} from "@tropicalhub/kit-workflow/testing";
runEventStoreConformance("my store", async () => ({ store: myStore }));
runWorkflowConformance("my store", async () => ({ store: myStore })); // the engine on your storage, in a reference workflow
```

`createFakeProvider` (from kit-ai) is the fake model; `createMemoryEventStore` is the fake storage. Test the rules of YOUR workflow (which action sits behind which gate) with the engine and the fakes; the engine's guarantees are already covered by the conformance suite.

Errors tell you the fix and carry a stable `code` (`approval_required`, `gate_not_open`, `decision_not_allowed`, `decision_invalid`, `budget_still_exceeded`, `concurrency_conflict`, `unknown_signal`, ...). The core has no dependency beyond kit-ai and kit-tools; schema validation is a `parse` function or an object with `parse` (zod works on top, in the consumer).

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-workflow`

- `interface ActionContext<Input`: What an action stage gets on top of the stage context.
- `function actionIdempotencyKey(`: The key of the current execution of an action, or undefined without an approval.
- `class ActionNotPerformedError extends WorkflowError`: Thrown by `perform` to state that this attempt certainly left nothing outside (the request never left, or the other side refused it).
- `class ActionNotRetryableError extends WorkflowError`: Thrown by `perform` (or `precheck`) when running the action again on its own could repeat the effect, such as a send whose answer never came: the run goes to a person at once, and only `resume` runs it again.
- `const actionStage`
- `interface ActionStageSpec<Input`
- `const agentStage`
- `interface AgentStageSpec<I`
- `async function appendValidated<Input>(`: The only way the engine writes.
- `function applyEvent<Input>(`: Applies one event to a state (null before the run starts).
- `class ApprovalRequiredError extends WorkflowError`
- `function assembleTranscript<Input>(`: Joins the event log and the transcript records of one run into one immutable transcript.
- `interface AttemptRecord`: One failed attempt of a stage, kept so a person who takes over sees what was already tried.
- `interface AttemptTranscript`
- `interface BlockedExternal`: The way out of an agent stage that cannot go on: what was tried and the exact question for whoever can answer.
- `class BudgetStillExceededError extends WorkflowError`
- `const checkStage`
- `interface CheckStageSpec<Input`
- `const choiceDecisionSpec`: Decision specs to give an agent stage's `outcomes.needsDecision`.
- `function choiceGate<Input`: A gate that asks for one option (or several, when `multiple`): `choose` continues, `reject` takes `onReject` (default: end the run).
- `interface ChoiceOption`
- `interface ChoiceRequest`: (b) Two or three ways to act, each with its consequences and exactly one recommended.
- `class ConcurrencyError extends WorkflowError`: Another writer appended first (or the caller's `expectedLastSeq` is wrong).
- `interface CostSummary`
- `function createMemoryEventStore(options:`: An in-process store: same rules as the Postgres one, single process only.
- `function createMemoryTranscriptStore(options:`: An in-process store: same rules as the Postgres one, single process only.
- `function createRedactor(options: RedactorOptions`: The redactor every transcript uses.
- `function createWorkflowEngine<Input`: Builds the engine: the runner that moves a run through its declared stages, writing only validated events.
- `const criticalActionDecisionSpec`
- `function criticalActionGate<Input`: A gate for an action that is hard to undo.
- `interface CriticalActionRequest`: (c) An action that is hard to undo: what it does, its impact, why, and what happens if it is refused.
- `interface Decision`: A human decision.
- `class DecisionAlreadyAnsweredError extends WorkflowError`: Someone answered this question first (first answer wins).
- `class DecisionInvalidError extends WorkflowError`: The decision is incomplete (a rework needs its comment or instruction) or its edited output broke the gate's `validate` hook.
- `class DecisionNotAllowedError extends WorkflowError`
- `class DecisionNotOpenError extends WorkflowError`: The question is not open: the run is not waiting for an answer, or it waits for another question than the one named.
- `interface DecisionSpec<R`: A typed question a person answers: the request and the answer both pass a schema, and the log keeps both.
- `const DEFAULT_POLICY: WorkflowPolicy`
- `const DEFAULT_SECRET_KEYS`: Object keys whose text value is masked whatever it says (numbers are never masked: a token count is not a token).
- `const DEFAULT_SECRET_PATTERNS: readonly RegExp[]`: Strings shaped like the credentials of common services, masked inside any text.
- `function defineWorkflow<Input`: Declares a workflow and checks the declaration now: a wrong one throws with the fix, at boot instead of at the first run.
- `const DONE`
- `interface EngineDeps<Input`
- `interface EventEnvelope`
- `type EventPayload`
- `interface EventStore`: The append-only log, one per run.
- `type EventType`
- `interface ExchangeTranscript`
- `type FailureKind`
- `function findBudgetBreach(`: The budget the run has run past before the next call, or null.
- `interface GateApproval`
- `class GateNotOpenError extends WorkflowError`
- `interface GateOutcome`
- `interface GateSpec<Input`
- `const gateStage`
- `type GateTransition`: What a gate does with a decision.
- `class HeldSignalError extends WorkflowError`: A signal is waiting on an action that might have run: `resume` must say what to do with the one the person saw.
- `type InterventionCause`
- `class InvariantError extends WorkflowError`: An event sequence that would break the state machine (a skipped or reordered stage, a wrong attempt number, ...).
- `async function labelTranscript(`: A later fact about a run (the consumer knows it, the engine does not): a new record, never an edit of an old one.
- `async function listTranscripts<Input>(`: Every transcript of one scope that can be read, in run order.
- `function messagePreviewGate<Input`: A gate that previews a text: approve sends it as shown, edit replaces it, request_changes sends the run back with the instruction, reject discards.
- `interface MessagePreviewRequest`: (a) A text that will go out as shown: the person can edit it and send it.
- `class NotResumableError extends WorkflowError`
- `class OwnerConflictError extends WorkflowError`: `assign` found another owner than the one the caller expected: someone else took the run first.
- `function parseChoiceDecision(value: unknown, request: ChoiceRequest): Decision`
- `function parseChoiceRequest(value: unknown): ChoiceRequest`
- `function parseCriticalActionDecision(value: unknown): Decision`
- `function parseCriticalActionRequest(value: unknown): CriticalActionRequest`
- `function parseMessagePreviewDecision(value: unknown): Decision`: Kinds this union does not know pass through untouched: the gate answers them with `decision_not_allowed`.
- `function parseMessagePreviewRequest(value: unknown): MessagePreviewRequest`
- `function parseRecommendation(value: unknown): Recommendation`
- `const parseWith`
- `async function readTranscript<Input>(`: The transcript of a run, or null when the run has none in this scope (unknown, or another scope's).
- `interface ReadTranscriptDeps<Input>`
- `interface Recommendation`: What the author of a request advises.
- `interface RecordedCompletion`
- `type RecordedRequest`: The request of a call as it was sent, without what only the provider needs back (`replay`).
- `const REDACTED`
- `type Redactor`: Returns a copy of any JSON-like value with everything sensitive masked.
- `interface RedactorOptions`
- `function reduceEvents<Input>(`
- `interface ResumeInput`
- `class RunAlreadyExistsError extends WorkflowError`
- `class RunNotFoundError extends WorkflowError`
- `type RunStatus`
- `interface RunView<Input>`
- `type Schema<T>`: A zod-style object with `parse`, or a plain function.
- `interface SignalContext`: What a signal brought, kept for the next agent stage's input package.
- `type SignalEffect`: What a signal does to the run.
- `interface SignalInput`
- `class SignalInvalidError extends WorkflowError`
- `interface SignalRule`
- `interface SignalSpec<P`
- `interface StageContext<Input`
- `type StageDeclaration`
- `type StageKind`
- `interface StageTranscript`
- `interface ToolRunTranscript`
- `interface Transcript<Input`
- `interface TranscriptConfig<Input`: How a workflow engine records transcripts: `createWorkflowEngine({ ..., transcript })`.
- `type TranscriptEntry`: The record a run keeps besides its event log.
- `type TranscriptRecord`
- `class TranscriptScopeError extends WorkflowError`: A transcript write for a run that already belongs to another scope.
- `interface TranscriptStore`: Where the content of runs is kept, append only, one record per entry.
- `class UnknownSignalError extends WorkflowError`
- `class VersionChangeNotAllowedError extends WorkflowError`: A run only changes version while paused (gate, decision, budget, intervention): a step in flight would run half under each version.
- `interface Violation`: What a deterministic check found wrong.
- `interface Workflow<Input`
- `interface WorkflowDeclaration<Input`
- `class WorkflowDeclarationError extends WorkflowError`: The workflow declaration is wrong.
- `interface WorkflowEngine<Input`
- `class WorkflowError extends Error`: Base class of every rule the engine enforces.
- `type WorkflowEvent`
- `interface WorkflowPolicy`: The limits of one run, resolved per run (they may depend on the run's input).
- `interface WorkflowState<Input`

### `@tropicalhub/kit-workflow/postgres`

- `function createPostgresEventStore(`
- `function createPostgresTranscriptStore(`
- `const fromBunSql`
- `function isUniqueViolation(error: unknown): boolean`: True for the duplicate-key error (SQLSTATE 23505).
- `async function migrateWorkflowEvents(db: SqlRunner): Promise<void>`: Applies the table and triggers (idempotent).
- `async function migrateWorkflowTranscript(db: SqlRunner): Promise<void>`: Applies the transcript table and its immutability triggers (idempotent).
- `interface SqlRunner`: The smallest SQL surface the store needs.

### `@tropicalhub/kit-workflow/queue`

- `function createWorkflowQueue(options: WorkflowQueueOptions): WorkflowQueue`
- `interface SignalPayload extends StepPayload`
- `interface StepPayload`
- `interface WorkflowQueue`
- `interface WorkflowQueueOptions`

### `@tropicalhub/kit-workflow/schedule`

- `function defineScheduledRun<Result>(`: Declares one scheduled job on kit-queue: the job to register in the worker and the recurring entry in the scheduler.
- `function scheduledAssistant<Output, Context extends ToolContext`: Schedules one assistant answer per tick; the queue job history is the record of each run.
- `interface ScheduledAssistantFailure`
- `interface ScheduledAssistantSpec<`
- `interface ScheduledAssistantSuccess<Output>`
- `interface ScheduledRun`
- `interface ScheduledRunContext`
- `function scheduledWorkflow<Input>(`: Schedules a workflow start on each cron/interval tick; the job history and the workflow event log are the record.
- `interface ScheduledWorkflowSpec<Input> extends ScheduleSpec`
- `interface ScheduleSpec`

### `@tropicalhub/kit-workflow/testing`

- `function createReferenceWorkflow(`: The workflow the conformance suite drives: analyze (agent) -> draft (agent, with a check) -> legal (gate) -> review (gate with edit and rework) -> publish (action behind review) -> release (gate) -> ship (action behind r
- `function runEventStoreConformance(`
- `function runTranscriptStoreConformance(`: The contract of a `TranscriptStore`: order, copies, one scope per run for good, and no reading across scopes.
- `function runWorkflowConformance(`
- `const SECRET_MARKER`
- `interface StoreConformanceSetup`
- `interface TranscriptStoreConformanceSetup`
- `interface WorkflowConformanceSetup`

<!-- exports:end -->
