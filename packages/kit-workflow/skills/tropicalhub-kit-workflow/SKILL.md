---
name: tropicalhub-kit-workflow
description: Guides correct use of @tropicalhub/kit-workflow, declarative agentic workflows for Bun (defineWorkflow, agentStage, actionStage, gateStage, checkStage, messagePreviewGate, choiceGate, criticalActionGate, createWorkflowEngine, createMemoryEventStore, createPostgresEventStore, createWorkflowQueue, defineScheduledRun, scheduledWorkflow, scheduledAssistant, runWorkflowConformance, runEventStoreConformance). Use when the user builds an agentic or multi-step AI flow, human approval before an action, a review or approval gate, resuming a run after a restart, a cost budget or retry limit for model calls, an event log or event sourcing for runs, external signals such as a customer reply or a webhook that must reach a running flow, assigning a run to an owner, pinning a run to a version of its rules, needs_decision or blocked_external outcomes, scheduled/cron runs of a workflow or assistant, or when code imports @tropicalhub/kit-workflow, @tropicalhub/kit-workflow/postgres, /queue, /schedule or /testing. Also use to test a workflow with the fake provider and the memory store.
---

# @tropicalhub/kit-workflow

Use this skill whenever code declares, runs, resumes or tests an agentic workflow with `@tropicalhub/kit-workflow`. Runtime is Bun. No third-party dependencies; model access comes from `@tropicalhub/kit-ai`, background execution from `@tropicalhub/kit-queue`, tools from `@tropicalhub/kit-tools`.

## When to use it

Use it when a process mixes model steps with real-world consequences and a person must be able to stop, correct or approve it: draft, review, send. Do not use it for a single model call (use `defineAssistant` from kit-ai) or for plain background work (use kit-queue).

## Mental model

- A workflow is data: `defineWorkflow({ key, stages, policy, signals })`. Stages run in the declared order. The code decides the next stage; no model picks or reorders one, and the one jump forward is a declared `skip`. The only way back is a rework path you declared (`goto` in a gate, `reopen` or `invalidate` in a signal rule).
- Four stage kinds: `agentStage` (one model step, typed input and output), `checkStage` (deterministic, no model), `gateStage` (a pause for a person) and `actionStage` (the one external write, behind a gate).
- A run is an append-only event log. State is always `reduceEvents(workflow, log)`; nothing lives in memory that the log cannot rebuild. A new process resumes exactly where the last one stopped, and a gate waiting for a person holds no process, job or timer.
- The model sees only the typed package that `input.build` returns, validated by `input.schema`. Nothing else of the run reaches it.
- Money is integer micro-dollars. Every model call becomes a `model_called` event with model, tokens and cost.

## Recipe: declare a new workflow

1. **Model the run as stages in order.** Typical shape: `agent` (analyze) then `agent` (draft, with `checks`) then `gate` (review) then `action` (the write). Put every irreversible effect in an `actionStage`, never in an agent stage, `enrich` or a tool.
2. **Give each agent stage a strict input package.** `input.build` returns only the fields that stage needs (not `state.input` whole); `input.schema` rejects anything else. A field outside the schema fails the attempt with `input_error` before the model is called. This is what keeps one run's other data out of a prompt.
3. **Type the output.** `output.schema` is a parse function or a zod-style object with `parse`; add `jsonSchema` so the provider asks for the right shape. Use `checks: (output) => violations` for rules the schema cannot express; violations fail the attempt and feed the next one in `state.lastViolations`.
4. **Put a gate before every action.** Use `messagePreviewGate` for a text that goes out as shown, `choiceGate` for two or three options with consequences (exactly one recommended), `criticalActionGate` for something hard to undo. Use plain `gateStage` when you need only approve, edit, request changes or reject. Declare where each decision goes: `to: "continue"`, `goto` (back only) or `discard`.
5. **Write the action behind its gate.** `actionStage({ name, requires: "<gate>", perform })`. Read what was approved from `state.approved.<gate>` (the reviewed output, or the person's edit), never from `state.outputs`.
6. **Set the policy.** `policy: { maxStageAttempts, budgets: { runUsdMicros, stageUsdMicros }, maxReworkRounds }`. Without `maxReworkRounds` a person may send the run back any number of times; a gate that sends it back on its own (`requireRecommendation`) goes to a person once the run was already sent back `maxStageAttempts` times.
7. **Declare a `skip` only for work a run can do without.** `agentStage({ skip: { to, when } })`: a synchronous boolean `when` reads the checked output before `enrich`. A condition on a value only `enrich` creates goes in `skip: { to, whenEnriched }` instead (never read it from `when`: it is not there yet, so the jump always or never fires); when that predicate fails, `resume` runs `enrich` again (as a rework does), so its effect must replace what the earlier run left, never be ignored as already done. The run continues at `to`, which may be a gate that reviews nothing jumped over. No approval comes with the jump: the gate treats it as any arrival (it waits for a decision, or takes `onNotRecommended` when `requireRecommendation` finds none). `defineWorkflow` refuses a jump over a gate or action that guards anything not jumped; a check that must always run goes outside the jump. Before the first jump, every process that reads or writes the log runs a version with `skip`; before the first jump onto a gate, one newer than 0.2.0, which refuses that log (so there is no rolling back to it afterwards).
8. **Declare signals** for things that happen outside (reply, webhook): `signals: { name: { payload, rules } }`.
9. **Build the engine** with `createWorkflowEngine({ workflow, store, provider, models })`: memory store and fake provider in tests, `createPostgresEventStore(fromBunSql(sql))` (after `migrateWorkflowEvents`) and the gateway provider in production. For background execution use `autoAdvance: false` plus `createWorkflowQueue`.
10. **Drive it:** `engine.start({ runId, input, version? })` runs until the first pause, `engine.decide(runId, gate, { decision, decidedBy, ... }, { requestSeq: state.pendingGate.seq })` answers a gate, `engine.answer(runId, decision, { requestSeq: state.pendingDecision.seq })` answers a `needs_decision`, `engine.resume(runId, { by, extraBudgetUsdMicros? })` continues a paused or stuck run, `engine.signal(runId, { name, key, payload })` records an outside event.

## Typed requests and the recommendation rule

A gate can carry a typed request (what the person is shown, stored in the log) and a typed decision (validated against that request). `messagePreviewGate`, `choiceGate` and `criticalActionGate` ship the three kinds with their decisions already wired.

- `criticalActionGate` always sets `requireRecommendation`. A request whose `recommendation.verdict` is not `approve` does not open the gate: the engine logs `gate_bypassed` with the reason and follows `onNotRecommended`, which must go back to an earlier stage or end the run, never forward. The declaration is refused otherwise.
- Make the model that builds the request produce the recommendation honestly; the rule only works if the author is allowed to say "do not do this".
- `choiceGate` requires 2 or 3 options with unique ids and exactly one `recommended`; `choose` validates the selected ids against the request.

## Agent outcomes

With `outcomes`, an agent answers `{ outcome: "resolved", output }`, `{ outcome: "needs_decision", request }` or `{ outcome: "blocked_external", question, evidence, attempted }`.

- Use `needs_decision` when the model reaches a fork that is a person's call. Declare it with `outcomes: { needsDecision: criticalActionDecisionSpec() }` (or `choiceDecisionSpec()`). The run waits in `waiting_decision`; `engine.answer` re-runs the stage with the answer in `state.answers`, so read it in `input.build`. Always pass `requestSeq` (the `seq` of `state.pendingDecision`): the first answer wins, a repeat throws `DecisionAlreadyAnsweredError` and a stale or closed question `DecisionNotOpenError`. With the queue adapter use `queue.answer(runId, requestSeq, decision)`, which also enqueues the next step.
- Use `blocked_external` when the model cannot go on without something it cannot get (a missing fact, a system it cannot reach). The run goes to the intervention queue with the question and what was tried, with no new attempt. Declare it with `blockedExternal: true`.
- Do not use either to hide a validation failure: a bad output is an attempt, retried up to `maxStageAttempts`, then `needs_intervention` with `intervention.history`.
- A `needs_decision` that does not recommend approving (with `requireRecommendation`) is refused as an attempt with rule `not_recommended`.

## Scheduled runs

Use `@tropicalhub/kit-workflow/schedule` to run a workflow or assistant on a cron/interval through kit-queue:
`defineScheduledRun({ name, cron? | everyMs?, timeZone?, run })` returns the `job` for the worker and the `recurring` entry for `createRecurringScheduler`. `scheduledWorkflow(workflows, { name, cron, input })` starts one run per tick with run id `${name}:${job.id}`; `scheduledAssistant({ name, everyMs, assistant, provider, ledger, question, onResult })` answers one question per tick with reference `schedule:${name}:${job.id}` (attempts stay 1; failures call `onFailure` and fail the job with the code). History is the kit-queue job history plus the workflow log.

## Pitfalls

- **Stage order is the design.** An action stage must come after the gate it `requires`; the declaration throws at boot otherwise, with the fix. A `goto` can only point backward. Check the order before anything else when a run does something surprising.
- **Action only after approval, enforced twice.** Do not look for a way around the gate. Calling `engine.executeAction` directly still fails with `approval_required` without the approval. If a step must happen without a person, it is an `agentStage` `enrich`/tool that is reversible or idempotent, not an action.
- **`perform` is at least once: pass `context.idempotencyKey` on.** The engine logs the result before completing and never performs a logged result again, but a crash, a lost lease or a timed-out job between the call and the log calls it again. The key is the same across attempts and processes and changes on a new approval (or a rework that runs a completed action again). Do not build your own from `runId` alone: it would swallow the next approved send.
- **A send that must not go out twice:** declare `actionStage({ ..., autoRetry: false })`, or throw `new ActionNotRetryableError(message)` from `perform` when the outcome is unknown. Without one of them a failure is retried at once up to `maxStageAttempts`. The run waits in `needs_intervention` (`cause: "not_retryable"`); on `resume`, `perform` gets the same key, so look the effect up by it before sending again. Only `autoRetry: false` also covers a process that dies mid-send.
- **Say when nothing happened.** A plain error from `perform` means the outcome is unknown, and a later signal back waits for a person. When nothing can have left (the request was never sent, or the other side answered that it did nothing), throw `new ActionNotPerformedError(message)`: a signal back then applies on its own. Never for a timeout or a lost connection after sending. It changes no retry rule (with `autoRetry: false` the signal applies and the run still waits for `resume`), and an earlier attempt of unknown outcome still keeps the signal held.
- **Always pass `requestSeq` when deciding a gate** (`state.pendingGate.seq`, the opening the person saw). Without it a decision from a stale screen lands on whatever the gate asks now, for example after a signal sent the run back to drafting and the gate reopened with another text.
- **Do not put the whole input in the model's package.** `build: ({ state }) => state.input` defeats the isolation. Pick fields.
- **`enrich` is not behind a gate.** It runs right after a valid output. Keep it deterministic, reversible or idempotent, and never an irreversible write.
- **Version pinning is explicit.** A run keeps the `version` it started with. Moving it is `engine.changeVersion(runId, { version, by, inputPatch })`, only while paused (`waiting_gate`, `waiting_decision`, `paused_budget`, `needs_intervention`); a running or ended run throws `VersionChangeNotAllowedError`. `inputPatch` is shallow-merged and validated by the workflow's `input` schema before anything is written. Read the version in `state.version` to pick rules; never branch on a global.
- **Signals never advance a run.** Under `autoAdvance`, `engine.signal` drives only when it sent the run back; with a queue use `queue.deliverSignal`, or follow `engine.signal` with `queue.kick(runId)`. A signal can attach context, reopen an earlier agent or check stage, or revoke a gate's approval; it cannot skip a stage or an approval, and it cannot go back over an action that ran. While an action may have run without a result the rewind is held (`state.heldRewind`): applied only if no attempt can have run (`perform` never called, or it threw `ActionNotPerformedError`), dropped if a result is logged, otherwise the run stops for a person (`intervention.cause: "signal_held"`) and `resume` must say `heldSignal: { choice, seq: state.heldRewind.seq }`, with `"apply"` (did not run, go back) or `"dismiss"` (run with the same key). Offer both in the UI whenever the run is paused with `state.heldRewind` set, whatever the cause, send back the `seq` that was on screen, and on `HeldSignalError` show the new signal before asking again. Code that sends a signal and then resumes on its own must stop when `state.heldRewind` is set: that resume belongs to a person. Every new `key` is a new event. For a signal your own code restates and may resend under a new key (a refusal, a status), declare `collapseHeldCopies: true` so a resend of a held one writes nothing (`duplicate: true`); never for outside events. To send a run from a gate or from a stage in progress back to drafting, use `reopen` (`invalidate` only revokes an approval already given); add `attach` so the next draft sees the signal. The answer of a model call that was in flight is dropped and its cost kept. The dedup key (`name` + `key`) must come from the event itself (message id, webhook id), not a random value, or repeats count twice.
- **Owner is bookkeeping, not control.** `engine.assign(runId, { to, by, expectedOwner })` records who holds the run. Claim with `expectedOwner: null` so two simultaneous claims cannot both win (`OwnerConflictError`, `owner_conflict`). Owning a run never runs or queues a step.
- **Budgets are checked before each call, from the log.** A run past the limit stops in `paused_budget`, and `resume` must add enough (`extraBudgetUsdMicros`) or it throws `budget_still_exceeded`. A `ledger` is an optional second guard.
- **Queue execution defaults to `attempts: 1`** because a step may pay for a model call. A run whose job died comes back with `workflows.resume`. Raise `attempts` only when every step is free or idempotent.
- **The queue runs one step of a run at a time** (kit-queue `concurrencyKey`) while the job holds its lease, so `resume` clicked twice or a signal during a step does not run it in parallel. This is the only supported way to have several processes drive runs: `autoAdvance` is for a single process, and `advance`, `step`, `executeAction` or `resume` of a `running` run without a queue take the run over (recovery only): that can overlap a call already in flight (a model call, a tool, a `perform`), because nothing tells a live executor from a dead one. A reconciliation loop over quiet `running` runs calls `workflows.kick(runId, { fresh: true })`: nothing is added while a step waits or runs. Keep `timeoutMs` above the longest step.
- **Postgres log is immutable.** Updates, deletes and truncates are refused by triggers; correct a run by appending events (decide, resume, signal), not by editing rows. A `ConcurrencyError` means another writer appended first: reread and retry.
- **A transcript is a second record, not more events.** To keep what went into each model call and tool run (for evals), pass `transcript: { store, scope, context?, redact? }` to the engine and read it back with `readTranscript`. Never put prompts in the event log (it is reloaded before every call), never skip the redactor, and never read a run through a scope other than the one it was written under. Calls a stage makes outside its tool loop are not recorded.
- **Errors say the fix.** Read the message and the stable `code` (`approval_required`, `gate_not_open`, `decision_not_allowed`, `decision_invalid`, `concurrency_conflict`, `unknown_signal`, ...). Do not catch and swallow them.

## Test with the fakes

`createFakeProvider` (kit-ai) is the fake model and `createMemoryEventStore` is the fake store.

```ts
import { expect, test } from "bun:test";
import { createFakeProvider } from "@tropicalhub/kit-ai";
import { createMemoryEventStore, createWorkflowEngine } from "@tropicalhub/kit-workflow";
import { noteFlow } from "./note-flow";

test("the note is sent only after the approval", async () => {
  const provider = createFakeProvider({ respond: () => ({ text: "A short note." }) });
  const engine = createWorkflowEngine({
    workflow: noteFlow,
    store: createMemoryEventStore(),
    provider,
  });
  const waiting = await engine.start({ runId: "r1", input: { topic: "launch" } });
  expect(waiting.status).toBe("waiting_gate");
  await expect(engine.executeAction("r1", "send")).rejects.toMatchObject({
    code: "approval_required",
  });
  const done = await engine.decide("r1", "review", { decision: "approve", decidedBy: "editor" });
  expect(done.status).toBe("done");
});
```

- Script specific model turns with `provider.script({ ... }, { ... })` (one answer per call, in order); `provider.calls` shows each prompt, so you can assert what the model was and was not shown.
- Test the rules of YOUR workflow: which action sits behind which gate, what each decision does, what a signal does in each stage, where a budget stops. The engine's own guarantees are already proven by the conformance suites.
- Writing a store or adapter? Prove it:

```ts
import {
  runEventStoreConformance,
  runWorkflowConformance,
} from "@tropicalhub/kit-workflow/testing";

runEventStoreConformance("my-store", async () => ({ store: myStore }));
runWorkflowConformance("my-store", async () => ({ store: myStore })); // the engine on your store
```

## Checklist

- Every irreversible effect is in an `actionStage` with `requires` on a gate.
- Each agent stage builds a minimal typed input; nothing else of the run reaches the model.
- Rework paths (`goto`, `reopen`) are declared, and `maxReworkRounds` bounds them.
- `policy` has `maxStageAttempts` and a budget; the intervention path is handled by a person or a screen.
- Signals have a dedup key that comes from the event.
- `perform` hands `context.idempotencyKey` to the external system.
- Every gate decision from a UI or an API carries `requestSeq`.
- Tests cover the gates and actions of this workflow with the fake provider; stores pass `runEventStoreConformance` and `runWorkflowConformance`.
