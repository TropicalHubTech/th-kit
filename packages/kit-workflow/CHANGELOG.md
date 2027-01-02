# @tropicalhub/kit-workflow

## 0.4.6

### Patch Changes

- Updated dependencies [c3d467d]
- Updated dependencies [4eecb56]
  - @tropicalhub/kit-ai@0.11.0

## 0.4.5

### Patch Changes

- Updated dependencies [1f12ae4]
  - @tropicalhub/kit-ai@0.10.0

## 0.4.4

### Patch Changes

- Updated dependencies [f0b90a4]
- Updated dependencies [e135f13]
  - @tropicalhub/kit-tools@0.6.0
  - @tropicalhub/kit-ai@0.9.0

## 0.4.3

### Patch Changes

- 20decc6: `@tropicalhub/kit-ai` brings a model catalog: declare a provider (driver, key, optional address) and list what its own API offers.

  - `/catalog`: `createModelCatalog` for `anthropic`, `claude-subscription`, `openai`, `openrouter`, `gemini`, `groq`, `mistral`, `deepseek`, `xai`, `ollama` and any `openai-compatible` address; live lists that are remembered (`createPostgresModelListStore`, `sql/ai-models.sql`), `resolve` by family, `newerThan`, and a priced `provider()`.
  - `/models` (browser-safe): readable names, families, `modelOptions` for a picker. `/icons` and `/icons/react`: provider and maker icons (from lobe-icons, MIT). `/prices`: the table of known prices with their sources.
  - The gateway takes `maxTokensField` and `omitTemperature`. `AiProvider` may carry `pricing` and `isCovered`.

  **Changes behaviour: a model with no price is now refused** instead of being charged a made-up fallback price. This applies to `createPricing`, `defaultPricing`, `answer`, `runToolLoop`, workflows and eval replays, and also to tests that use invented model ids (ids starting with `fake/` are still free).

  Migrating:

  - Give the price of each model you pay per use (`createPricing({ prices })`), or keep the old behaviour with `createPricing({ fallback: FALLBACK_PRICE })`. First-party list prices are already in the kit's table, which now replaces the fallback for them: recorded costs change.
  - `AiErrorCode` and `AnswerFailure` gain `"price_unknown"`: a `switch` or `Record` over them that must be exhaustive needs the new case.
  - A router, or a provider marked by `coveredProvider`, now brings its pricing: `answer` uses it when you pass none.

- Updated dependencies [20decc6]
  - @tropicalhub/kit-ai@0.8.0

## 0.4.2

### Patch Changes

- Updated dependencies [25b81b4]
  - @tropicalhub/kit-tools@0.5.0
  - @tropicalhub/kit-ai@0.7.1

## 0.4.1

### Patch Changes

- Updated dependencies
  - @tropicalhub/kit-ai@0.7.0

## 0.4.0

### Minor Changes

- 3aa4567: Added `@tropicalhub/kit-workflow/schedule`: declarative cron/interval scheduled runs on kit-queue (`defineScheduledRun`, `scheduledWorkflow`, `scheduledAssistant`) with stable tick/run ids, workflow start idempotency, assistant result/failure hooks and job timeout signal.

### Patch Changes

- Updated dependencies [3e170eb]
- Updated dependencies [9af3321]
- Updated dependencies [ec31dad]
- Updated dependencies [4c3de2e]
  - @tropicalhub/kit-ai@0.6.0
  - @tropicalhub/kit-tools@0.4.0

## 0.3.5

### Patch Changes

- 9d6b95a: Fixed: when the cost ledger could not be reached on the first agent stage after boot, every agent stage failed until the process restarted. The next stage now asks again.
- Updated dependencies [9d6b95a]
- Updated dependencies [9d6b95a]
- Updated dependencies [9d6b95a]
  - @tropicalhub/kit-ai@0.5.1
  - @tropicalhub/kit-queue@0.3.3
  - @tropicalhub/kit-tools@0.3.1

## 0.3.4

### Patch Changes

- Updated dependencies [8feb4fd]
  - @tropicalhub/kit-queue@0.3.2

## 0.3.3

### Patch Changes

- Updated dependencies [e2b1958]
- Updated dependencies [dee7282]
  - @tropicalhub/kit-ai@0.5.0

## 0.3.2

### Patch Changes

- 3f283c8: `deliverSignal` tries again a delivery that had run out of attempts. Before, the dead job still owned the key, so every repeat of the webhook was dropped and the signal never reached the run.
- c5c01e6: Fixed: when `start` or `decide` of `createWorkflowQueue` wrote its event and the queue then failed, the run stayed `running` with no job, and calling again only threw `RunAlreadyExistsError` or `GateNotOpenError`. The repeat still throws, and now enqueues the missing step, as `answer` and `resume` already did. It does so only while nothing ran since that call: a run whose step died still needs `resume`.
- 23c1ad2: Fixed: a NUL character, or an emoji cut in half, anywhere in a payload made Postgres refuse the whole write. When it was in the answer of an action, the action had happened and the log never said so. Both are now stored as the replacement character (U+FFFD), in the event log and in the transcript, and `append` returns exactly what was stored.
- 7a58dec: Fixed: `toolContext` of an agent stage ran after the cost was reserved in the ledger. When it threw, the reservation was never settled (it counted against the month and the run until the end of the period) and the run stayed `running` with the error lost in the step's job. It is now built together with the stage input, before any reservation, and a failure pauses the run as `input_error` like a failure of `input.build`.
- c40d5c2: Fixed: the cost an agent stage reserves in the ledger counted only the texts of the first call, not the answer's schema nor the tool definitions, which providers charge as part of the prompt. With large tools the ledger held less than the stage could cost and a ceiling could be passed. Reservations grow by that amount: a ceiling with room for only a few calls may refuse a little earlier.
- Updated dependencies [de5bcc0]
- Updated dependencies [24afd99]
- Updated dependencies [ddd432c]
- Updated dependencies [c987da2]
- Updated dependencies [69450a1]
- Updated dependencies [14d42b1]
- Updated dependencies [fa6fa3c]
- Updated dependencies [40d25ad]
- Updated dependencies [f5678cd]
- Updated dependencies [62e3dc7]
- Updated dependencies [5f6a0cf]
- Updated dependencies [ba009e9]
  - @tropicalhub/kit-ai@0.4.2
  - @tropicalhub/kit-queue@0.3.1
  - @tropicalhub/kit-tools@0.3.0

## 0.3.1

### Patch Changes

- Updated dependencies [d0e05be]
  - @tropicalhub/kit-tools@0.2.0
  - @tropicalhub/kit-ai@0.4.1

## 0.3.0

### Minor Changes

- 38872f2: An agent stage's `skip` may declare `whenEnriched` instead of `when`: the same jump, asked after `enrich` and reading what it returned, for a condition on a value only `enrich` knows. Declare one of the two. A `whenEnriched` that throws or answers no boolean sends the run to a person without another model call. The action `enrich` reported stays in the log as a late `action_executed`, the intervention names it (cause `not_retryable`), and `resume` runs `enrich` again, so that effect must replace what the earlier run left. Replay follows the recorded jump and asks neither. Type change: `skip.when` is now optional, so code that calls `stage.skip.when` itself has to narrow it.

  Fixed: a gate with `requireRecommendation` that sent the run back through `onNotRecommended` ignored `maxReworkRounds` and could loop, paying a model call each round. It now goes to `needs_intervention` (cause `rework_limit`) past the limit. A gate with no declared limit does the same once it has already sent the run back `maxStageAttempts` times; a person's decisions count in that number and are never limited by it.

  Some error messages are shorter; their `code`s are unchanged.

- 39478b2: An agent stage's `skip` may also land on a gate stage, when the gate reviews nothing the jump passes over (a gate without `reviews` included). No approval comes with the jump: the gate treats it as any arrival, so it waits for its own decision, or takes `onNotRecommended` when `requireRecommendation` finds no recommendation. Upgrade every process that reads the log before declaring such a jump: 0.2.0 refuses a log whose jump landed on a gate, so there is no rolling back to it once one is written.
- e597445: A run can keep a transcript for evals. `createWorkflowEngine({ transcript: { store, scope, context?, redact?, onError? } })` records the context locked at `start`, every model call (the request as sent, the answer, tokens, cost) and every tool run (input, outcome, output) of the agent stages, in a `TranscriptStore` of its own (`createMemoryTranscriptStore`, `createPostgresTranscriptStore` with `migrateWorkflowTranscript`; append-only at the database). `readTranscript` joins it with the event log (input, stage outputs, gate decisions, cost, how the run ended) into one frozen `Transcript`; `labelTranscript` adds a later fact as a new record. A run belongs to the scope of its first write for good, secrets are masked before anything is stored (`createRedactor`), and a write that fails never fails the run. `runTranscriptStoreConformance` checks a store of your own. kit-ai: `runToolLoop` takes `onExchange` (what each model call was asked and answered, or how it failed) and `onToolRun` (each tool the model asked for, with the input it gave).

### Patch Changes

- Updated dependencies [ec8aa13]
- Updated dependencies [00ef9b5]
- Updated dependencies [96d44ad]
- Updated dependencies [e597445]
  - @tropicalhub/kit-ai@0.4.0

## 0.2.0

### Minor Changes

- 3c50f2e: An agent stage may declare a forward jump, `skip: { to, when: (output, state) => boolean }`, for stages a run turns out not to need. `to` must be a later agent or check stage. `when` is synchronous, returns a boolean and reads the checked output before `enrich`. `defineWorkflow` refuses a jump over a gate or action that guards anything not jumped, and a rework or reopen into the middle of one. A jump clears what an earlier pass left in the jumped stages, keeping what an action did. The jump is recorded in the log (`stage_completed.skippedTo`), so replay never evaluates `when` again and survives a later change of the declared skip; logs without the field reduce as before, except that a run past its last gate reads as `done` (see below). Also fixed: a workflow whose last stage is a gate is now `done` when the gate approves, instead of failing with `InvariantError` after 200 steps. That approval is marked in the log (`gate_decided.endsRun`) and is final, as any `done`. Logs of 0.1.0 have no mark: a run they left past its last gate, stuck there or not, reads as `done` (with `state.isReopenable`), and signals still send it back as they did.

  Upgrading, only for a workflow that declares `skip`: move every process that writes or reads its log to this version before the first jump, with no rolling update. 0.1.0 ignores `skippedTo` and puts such a run at the next declared stage, so there is no rollback once a run has jumped.

  The same holds for a workflow that ends in a gate and declares a `reopen` or `invalidate` signal: 0.1.0 ignores `endsRun`, so a signal it delivers to a run that 0.2.0 finished sends the run back, and 0.2.0 cannot load what 0.1.0 writes next.

## 0.1.0

### Minor Changes

- 6046439: New `@tropicalhub/kit-workflow`: declarative agentic workflows (agent, action, gate and check stages in a fixed order), state rebuilt by a pure reducer over an append-only event log (memory and Postgres stores), human gates with typed requests and decisions (message preview, choice, critical action with a mandatory recommendation), agent outcomes (`resolved`, `needs_decision`, `blocked_external`), budgets, bounded retries ending in a person, idempotent external signals, an event subscription hook, a kit-queue adapter (one job per step) and conformance suites (`runEventStoreConformance`, `runWorkflowConformance`).

  The package ships a full README and an agent skill (`tropicalhub-kit-workflow`, installed by `th-skills`).

- 68978e2: `engine.changeVersion(runId, { version, by, inputPatch })` moves a paused run to another version of the rules it was started under: it records `version_changed` (from, to, who asked), merges `inputPatch` into the run's input (validated by the workflow's `input` schema before anything is written) and never runs a step. Only a paused run may change (`waiting_gate`, `waiting_decision`, `paused_budget`, `needs_intervention`); a run that may have a step in flight or has ended is refused with `VersionChangeNotAllowedError`. Lets a consumer pin a run to a snapshot of its rules and upgrade it only by an explicit, logged action.
- 5806775: Concurrent writers no longer lose what already happened or run a step twice.

  - A model call or an external effect whose append conflicts with another write (an owner change, a signal, a decision) is written again; if the run moved on it is kept with `isLate: true`. Before, the job failed and repeated the effect, and the cost disappeared from the log.
  - `perform` and `precheck` receive `context.idempotencyKey`, the same for every attempt of one approved execution, and a logged result is no longer prechecked again. External effects are at least once: pass the key on.
  - Signals written by this version never go back over an action that ran. While one may have run without a logged result, the rewind is held: it applies on its own only if no attempt can have run, is dropped if the result is logged, and otherwise a person decides (`needs_intervention`, cause `signal_held`): `resume` then requires `heldSignal: { choice: "apply" | "dismiss", seq: state.heldRewind.seq }` and throws `HeldSignalError` without it, for another choice, or when a newer signal was held meanwhile. An attempt replaced by a newer one never calls `perform` and stops driving the run. A version change written by this version counts as a new opening of the waiting gate and of the open question. A `reopen` during a model call keeps the cost and drops the stale answer.
  - `engine.decide` and `queue.decide` take `{ requestSeq: state.pendingGate.seq }` and refuse a gate reopened since; decisions, resumes and step writes survive unrelated writes; the rework limit is written together with the decision.
  - The queue adapter runs one step of a run at a time across workers. `kick(runId, { fresh: true })` (recovery and `resume` of a running run) adds nothing while a step waits or runs.
  - New: actions that must not repeat. `perform` throws `ActionNotRetryableError`, or the stage declares `autoRetry: false` (also covers an attempt that never reported); the run goes to `needs_intervention` with cause `not_retryable` and only `resume` runs it again. `stage_failed` gains `outcomeUnknown`.
  - New: `ActionNotPerformedError`. `perform` throws it to state that the attempt left nothing outside: it does not count as possibly executed and a signal back applies on its own. It changes no retry rule. Any other error still means the outcome is unknown. `stage_failed` of an action says `outcomeUnknown: false` when the attempt certainly did nothing.
  - Every new `key` of a signal is a new event: written and remembered, and a person who saw an older held signal must look again. `state.heldRewind.signals` lists what is waiting. New: `collapseHeldCopies: true` on a signal declaration, for a signal your own code restates and may resend under a new key: while one with the same payload is held, another writes nothing (`duplicate: true`), so resending neither grows the log nor makes a person's answer stale.
  - With `autoRetry: false`, a signal held during a call that did nothing now takes the run back and leaves it in `needs_intervention` until `resume`, instead of running on.
  - One driver per run. New `state.driveSeq` (derived): the `seq` of the last event that handed the run over (a new attempt, a person's act, a pause, a way back). An executor that no longer holds it logs only what already happened (`isLate`) and stops, even when its effect succeeded: whoever drives completes the stage from that result without performing again. It reads the log right before each model call, tool, `enrich` and `perform`, and starts none once the hand-over is there. A hand-over written between that read and the call is not seen: the call goes out, is logged, and nothing follows it.
  - With a queue only the queue drives runs across processes: `decide`, `answer`, `resume` and `deliverSignal` write and enqueue; after a direct `engine.signal`, call `queue.kick(runId)`. `autoAdvance` is for a single process. `advance`, `step` and `executeAction` take the drive over and are for recovery.
  - Changed: under `autoAdvance`, `engine.signal` drives only when it sent the run back (it used to drive any running run). A signal from another engine that sends a running step back stops that executor: the sender drives from there, or `advance` does when the sender only records.
  - The same `heldSignal` answer by the same person, repeated while the run is running, returns the state, writes nothing and drives nothing, so a double click starts no second call and a `queue.resume` whose enqueue failed is healed by calling it again.
  - `queue.resume` no longer leaves a `running` run without a job when the running step pauses while the resume is being made.
  - An action is performed once whatever `perform` returned, `null`, `undefined` and `false` included: what counts is that a result is on record, not its value.
  - New: `actionIdempotencyKey`, `ActionContext`, `state.pendingGate`, `state.startedStages`, `state.actionInFlight`, `state.actionCompletedSeq`. Needs kit-queue with `concurrencyKey`.

  A log written by the previous release replays to the same state: its signals and version changes apply as they did when written (the events written by this version carry `isGuarded` and `renewsQuestion`). Its action failures have no `outcomeUnknown` and replay as calls that did nothing, so no signal is held for them unless an earlier attempt never reported. Do not read that as proof: check the external system by its idempotency key before resuming or letting a signal take the run back. Only the released format is covered, not logs written by unreleased builds of this change.

  Upgrading: stop every process that writes the log or enqueues steps (an API that records decisions included), apply kit-queue's `sql/queue.sql`, then start all of them on the new version. No rolling update, and no rollback once the new version has written: older reducers refuse or misread its events.

- b500c4b: A run now has an owner. `state.owner` (`string | null`, null at the start) changes only through the new `owner_changed` event (`from`, `to`, `by`), accepted in any status and stage (also `done` and `discarded`) and never touching the stage, the status or the approvals. `engine.assign(runId, { to, by, expectedOwner? })` records it: `to: null` releases the run, assigning to the current owner writes nothing, and a different current owner than `expectedOwner` throws `OwnerConflictError` (`owner_conflict`, carries `currentOwner`) without writing, so of two simultaneous claims (`expectedOwner: null`) only one wins. It retries up to 3 times on `ConcurrencyError`, rereading the owner, and never runs or queues a step. No migration is needed: the event is JSON in the same log.
- 17227e3: Answering an agent's question now works through the queue adapter. `queue.answer(runId, requestSeq, decision)` validates the answer against the typed request, records it with who answered, and enqueues the next step, so a consumer that only enqueues can resume a run in `waiting_decision`. The question has an identity: `state.pendingDecision` carries `seq`, and `engine.answer(runId, decision, { requestSeq })` is first-answer-wins: a repeat throws the new `DecisionAlreadyAnsweredError` (`decision_already_answered`, with `answeredBy`), a question that is not the open one throws the new `DecisionNotOpenError` (`decision_not_open`), neither writes, and two workers answering at once cannot both write. A repeated `queue.answer` still enqueues the step if the first caller died before enqueueing. The error for answering a run that waits for nothing changed from `InvariantError` to `DecisionNotOpenError`. No migration: the log events are unchanged.

### Patch Changes

- 7483de2: Replaying a long log is now linear. `reduceEvents` copied `signalKeys` and `context` on every `signal_received`, and the in-memory event store copied the whole log on every append, so both grew quadratically with the length of a run. `reduceEvents` now appends in place to the states it owns (`applyEvent` stays pure), and the memory store appends in place (`load` still returns copies). No public contract changes.
- Updated dependencies [28bdf3b]
  - @tropicalhub/kit-queue@0.3.0
