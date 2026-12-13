import { ApprovalRequiredError, InvariantError, VersionChangeNotAllowedError } from "./errors.ts";
import type {
  CostSummary,
  GateTransition,
  RunStatus,
  SignalEffect,
  Workflow,
  WorkflowEvent,
  WorkflowState,
} from "./types.ts";
import { isWork } from "./define.ts";

// The state machine. The state of a run is `reduceEvents(workflow, log)` and nothing else: no column, no cache that can drift.
// `applyEvent` is pure and throws `InvariantError` (or `ApprovalRequiredError`) for any event that would break a rule, so the
// order of stages and the approvals do not depend on the runner being right.

/**
 * The events that hand the drive of a run to somebody else: a new attempt, a person's act, a pause. A way back does it too
 * (see `rewind`); a fact (a model call, an effect), a completion, a signal that changes no position and the owner do not.
 */
const PASSES_DRIVE: ReadonlySet<WorkflowEvent["type"]> = new Set([
  "stage_started",
  "gate_opened",
  "gate_decided",
  "gate_bypassed",
  "decision_requested",
  "decision_answered",
  "budget_exceeded",
  "intervention_requested",
  "resumed",
]);

const emptyCost = (): CostSummary => ({
  totalUsdMicros: 0,
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  byStage: {},
});

function withoutKeys<T>(record: Record<string, T>, keys: readonly string[]): Record<string, T> {
  const copy = { ...record };
  for (const key of keys) delete copy[key];
  return copy;
}

/** Moves a run that goes on to `stage`: past the last declared one it is done. */
function enter<Input>(
  workflow: Workflow<Input>,
  next: WorkflowState<Input>,
  stage: string,
): WorkflowState<Input> {
  next.currentStage = stage;
  if (workflow.stage(stage).kind === "terminal") next.status = "done";
  return next;
}

/** Applies one event to a state (null before the run starts). Pure, except for the collections grown in place under `ownsState`. */
export function applyEvent<Input>(
  workflow: Workflow<Input>,
  previous: WorkflowState<Input> | null,
  event: WorkflowEvent,
  /** Only `reduceEvents` sets this: it owns every intermediate state, so growing collections can be appended to in place. */
  ownsState = false,
): WorkflowState<Input> {
  if (event.type === "run_started") {
    if (previous) throw new InvariantError("The run was already started.");
    if (event.seq !== 1) throw new InvariantError("The first event of a run must have seq 1.");
    if (event.workflow !== workflow.key)
      throw new InvariantError(
        `The run belongs to workflow "${event.workflow}", not "${workflow.key}". Use the matching engine.`,
      );
    return {
      runId: event.runId,
      workflow: event.workflow,
      input: event.input as Input,
      version: event.version,
      owner: null,
      currentStage: (workflow.stages[0] as { name: string }).name,
      status: "running",
      outputs: {},
      attempts: {},
      approvals: {},
      approved: {},
      actionResults: {},
      feedback: {},
      lastViolations: [],
      rounds: {},
      budgetBonusUsdMicros: 0,
      cost: emptyCost(),
      intervention: null,
      requests: {},
      pendingGate: null,
      pendingDecision: null,
      answers: {},
      history: {},
      pause: null,
      context: [],
      stageStartSeq: 0,
      startedStages: {},
      actionInFlight: null,
      heldRewind: null,
      actionCompletedSeq: {},
      signalKeys: {},
      driveSeq: 1,
      lastSeq: 1,
    };
  }

  if (!previous) throw new InvariantError(`Event ${event.type} before the run was started.`);
  const state = previous;
  if (event.seq !== state.lastSeq + 1)
    throw new InvariantError(`Invalid sequence: expected ${state.lastSeq + 1}, got ${event.seq}.`);
  const next: WorkflowState<Input> = {
    ...state,
    lastSeq: event.seq,
    driveSeq: PASSES_DRIVE.has(event.type) ? event.seq : state.driveSeq,
  };

  const requireRunning = (): void => {
    if (state.status !== "running")
      throw new InvariantError(
        `Event ${event.type} is not allowed while the run is ${state.status}.`,
      );
  };
  const requireCurrent = (stage: string): void => {
    if (state.currentStage !== stage)
      throw new InvariantError(
        `Event ${event.type} for stage "${stage}", but the current stage is "${state.currentStage}". Stages cannot be skipped or reordered.`,
      );
  };
  const requireApproval = (stage: string): void => {
    const declared = workflow.stage(stage);
    if (declared.kind === "action" && !state.approvals[declared.requires])
      throw new ApprovalRequiredError(stage, declared.requires);
  };
  /** A late record states something that already happened: it only needs a stage that did start. */
  const requireStarted = (stage: string): void => {
    if (state.startedStages[stage] === undefined)
      throw new InvariantError(
        `Event ${event.type} is late for stage "${stage}", which never started.`,
      );
  };

  switch (event.type) {
    case "stage_started": {
      requireRunning();
      requireCurrent(event.stage);
      const kind = workflow.stage(event.stage).kind;
      next.startedStages = { ...state.startedStages, [event.stage]: event.seq };
      next.actionInFlight =
        kind === "action"
          ? {
              stage: event.stage,
              uncertain: state.actionInFlight?.stage === event.stage,
              unresolved: true,
            }
          : null;
      if (kind === "gate" || kind === "terminal")
        throw new InvariantError(`Stage "${event.stage}" is not executable.`);
      requireApproval(event.stage);
      const expected = (state.attempts[event.stage] ?? 0) + 1;
      if (event.attempt !== expected)
        throw new InvariantError(`Invalid attempt: expected ${expected}, got ${event.attempt}.`);
      next.attempts = { ...state.attempts, [event.stage]: event.attempt };
      next.stageStartSeq = event.seq;
      return next;
    }

    case "model_called": {
      if (event.isLate) requireStarted(event.stage);
      else {
        requireRunning();
        requireCurrent(event.stage);
      }
      next.cost = {
        totalUsdMicros: state.cost.totalUsdMicros + event.costUsdMicros,
        calls: state.cost.calls + 1,
        inputTokens: state.cost.inputTokens + event.inputTokens,
        outputTokens: state.cost.outputTokens + event.outputTokens,
        byStage: {
          ...state.cost.byStage,
          [event.stage]: (state.cost.byStage[event.stage] ?? 0) + event.costUsdMicros,
        },
      };
      return next;
    }

    case "stage_failed":
      requireRunning();
      requireCurrent(event.stage);
      next.actionInFlight = afterFailure(state, event.outcomeUnknown === true);
      next.lastViolations = event.violations;
      next.history = {
        ...state.history,
        [event.stage]: [
          ...(state.history[event.stage] ?? []),
          {
            attempt: event.attempt,
            kind: event.kind,
            reason: event.reason,
            violations: event.violations,
          },
        ],
      };
      return !event.outcomeUnknown && appliesHeldRewind(state, event.stage)
        ? applyHeldRewind(workflow, next)
        : next;

    case "action_executed": {
      if (event.isLate) requireStarted(event.stage);
      else {
        requireRunning();
        requireCurrent(event.stage);
        requireApproval(event.stage);
      }
      const declared = workflow.stage(event.stage);
      // A result stands for the stage only under the execution it was performed for (a late one may belong to a revoked approval),
      // and a late one never replaces what is recorded: whatever else happened is in the log.
      const standing =
        declared.kind === "action"
          ? event.idempotencyKey === undefined
            ? !event.isLate
            : event.idempotencyKey === actionIdempotencyKey(state, event.stage, declared.requires)
          : !event.isLate;
      if (standing && !(event.isLate && hasRun(state, event.stage))) {
        next.actionResults = { ...state.actionResults, [event.stage]: event.result };
        // It ran: a signal that wanted it undone stays in the log only.
        if (state.actionInFlight?.stage === event.stage) {
          next.actionInFlight = null;
          next.heldRewind = null;
        }
      }
      return next;
    }

    case "stage_completed": {
      requireRunning();
      requireCurrent(event.stage);
      const declared = workflow.stage(event.stage);
      if (declared.kind === "gate" || declared.kind === "terminal")
        throw new InvariantError(`Stage "${event.stage}" is not completed by an execution output.`);
      requireApproval(event.stage);
      const from = workflow.indexOf(event.stage);
      const upcoming = event.skippedTo ?? workflow.next(event.stage);
      if (!upcoming) throw new InvariantError("There is no next stage.");
      const to = workflow.indexOf(upcoming);
      // What was jumped over no longer stands, so nothing of an earlier pass passes for this one's. An action that ran stays.
      const jumped = workflow.stages
        .slice(from + 1, to)
        .flatMap((stage) => (stage.kind === "action" ? [] : [stage.name]));
      // The log is followed even after the declared skip changes: any forward jump to a stage that does work replays, and so
      // does one to a gate that reviews nothing jumped over (it still waits for its own decision).
      const landing = workflow.stage(upcoming);
      if (
        event.skippedTo !== undefined &&
        !(
          to > from &&
          (landing.kind === "gate" ? !jumped.includes(landing.reviews!) : isWork(landing.kind))
        )
      )
        throw new InvariantError(`Stage "${event.stage}" cannot skip to "${upcoming}".`);
      next.outputs = withoutKeys({ ...state.outputs, [event.stage]: event.output }, jumped);
      next.approvals = withoutKeys(state.approvals, jumped);
      next.approved = withoutKeys(state.approved, jumped);
      next.attempts = { ...state.attempts, [event.stage]: 0 };
      next.lastViolations = [];
      next.actionResults = withoutKeys(state.actionResults, [event.stage]);
      next.feedback = withoutKeys(state.feedback, [event.stage]);
      next.history = withoutKeys(state.history, [event.stage]);
      next.answers = withoutKeys(state.answers, [event.stage]);
      if (declared.kind === "agent")
        next.context = state.context.filter((entry) => entry.seq > state.stageStartSeq);
      next.actionInFlight = null;
      next.heldRewind = null;
      if (declared.kind === "action")
        next.actionCompletedSeq = { ...state.actionCompletedSeq, [event.stage]: event.seq };
      return enter(workflow, next, upcoming);
    }

    case "gate_opened": {
      requireRunning();
      requireCurrent(event.gate);
      if (workflow.stage(event.gate).kind !== "gate")
        throw new InvariantError(`Stage "${event.gate}" is not a gate.`);
      next.status = "waiting_gate";
      next.pendingGate = { gate: event.gate, seq: event.seq };
      if (event.request !== undefined)
        next.requests = { ...state.requests, [event.gate]: event.request };
      return next;
    }

    case "gate_bypassed": {
      requireRunning();
      requireCurrent(event.gate);
      const gate = workflow.stage(event.gate);
      if (gate.kind !== "gate" || !gate.onNotRecommended)
        throw new InvariantError(`Gate "${event.gate}" declares no onNotRecommended path.`);
      return leaveGate(
        workflow,
        state,
        next,
        gate.name,
        gate.onNotRecommended,
        event.reason,
        undefined,
      );
    }

    case "decision_requested": {
      requireRunning();
      requireCurrent(event.stage);
      if (workflow.stage(event.stage).kind !== "agent")
        throw new InvariantError(`Stage "${event.stage}" is not an agent stage.`);
      next.status = "waiting_decision";
      next.pendingDecision = { stage: event.stage, request: event.request, seq: event.seq };
      return next;
    }

    case "decision_answered": {
      if (state.status !== "waiting_decision" || state.pendingDecision?.stage !== event.stage)
        throw new InvariantError(`Stage "${event.stage}" is not waiting for an answer.`);
      next.status = "running";
      next.answers = {
        ...state.answers,
        [event.stage]: { request: state.pendingDecision.request, decision: event.decision },
      };
      next.pendingDecision = null;
      next.attempts = { ...state.attempts, [event.stage]: 0 };
      return next;
    }

    case "gate_decided": {
      if (state.status !== "waiting_gate")
        throw new InvariantError(`Gate "${event.gate}" is not waiting for a decision.`);
      requireCurrent(event.gate);
      const gate = workflow.stage(event.gate);
      if (gate.kind !== "gate") throw new InvariantError(`Stage "${event.gate}" is not a gate.`);
      const kind = event.decision.decision;
      const transition = gate.decisions[kind];
      if (!transition)
        throw new InvariantError(`Decision "${kind}" is not declared for gate "${event.gate}".`);
      next.requests = withoutKeys(state.requests, [event.gate]);
      next.pendingGate = null;
      if ("to" in transition) {
        let approved: unknown;
        if (kind === "edit") {
          if (event.decision.editedOutput === undefined)
            throw new InvariantError("An edit needs the replacement output.");
          approved = event.decision.editedOutput;
        } else if (event.decision.selection !== undefined) {
          approved = { selection: event.decision.selection };
        } else if (gate.reviews !== undefined) {
          approved = state.outputs[gate.reviews];
          if (approved === undefined)
            throw new InvariantError(`There is no output of "${gate.reviews}" to approve.`);
        }
        next.status = "running";
        next.approvals = {
          ...state.approvals,
          [event.gate]: { decision: event.decision, seq: event.seq },
        };
        next.approved =
          approved === undefined ? state.approved : { ...state.approved, [event.gate]: approved };
        const entered = enter(workflow, next, workflow.next(event.gate) as string);
        // 0.1.0 left a run past its last gate `running`, where signals sent it back: its logs, without `endsRun`, keep that.
        if (entered.status === "done" && !event.endsRun) entered.isReopenable = true;
        return entered;
      }
      const text =
        "goto" in transition && transition.feedback === "comment"
          ? event.decision.comment
          : "goto" in transition && transition.feedback === "instruction"
            ? event.decision.instruction
            : undefined;
      if ("goto" in transition && transition.feedback && (text === undefined || text.trim() === ""))
        throw new InvariantError(`The decision "${kind}" needs its ${transition.feedback}.`);
      return leaveGate(workflow, state, next, event.gate, transition, text, gate.reviews);
    }

    case "budget_exceeded":
      requireRunning();
      next.status = "paused_budget";
      next.pause = { scope: event.scope, stage: event.stage };
      return next;

    case "intervention_requested":
      requireRunning();
      next.status = "needs_intervention";
      next.intervention = {
        stage: event.stage,
        reason: event.reason,
        cause: event.cause ?? "retries_exhausted",
        ...(event.blocked ? { blocked: event.blocked } : {}),
        history: state.history[event.stage] ?? [],
      };
      return next;

    case "resumed":
      if (state.status !== "paused_budget" && state.status !== "needs_intervention")
        throw new InvariantError(`There is nothing to resume while the run is ${state.status}.`);
      next.status = "running";
      next.intervention = null;
      next.pause = null;
      next.budgetBonusUsdMicros = state.budgetBonusUsdMicros + (event.extraBudgetUsdMicros ?? 0);
      next.attempts = { ...state.attempts, [state.currentStage]: 0 };
      if (state.actionInFlight)
        next.actionInFlight = { ...state.actionInFlight, unresolved: false };
      if (state.heldRewind !== null) {
        if (event.heldSignal !== "apply" && event.heldSignal !== "dismiss")
          throw new InvariantError("A signal is waiting: say whether `heldSignal` applies or not.");
        next.heldRewind = null;
        if (event.heldSignal === "apply")
          return applyHeldRewind(workflow, {
            ...next,
            actionInFlight: null,
            heldRewind: state.heldRewind,
          });
      }
      return next;

    case "version_changed": {
      const paused: readonly RunStatus[] = [
        "waiting_gate",
        "waiting_decision",
        "paused_budget",
        "needs_intervention",
      ];
      if (!paused.includes(state.status)) throw new VersionChangeNotAllowedError(state.status);
      if (event.from !== state.version)
        throw new InvariantError(
          `The run is on version "${state.version ?? "none"}", not "${event.from ?? "none"}". Read its state again before changing the version.`,
        );
      next.version = event.to;
      // What the person was looking at changed: a decision naming the old opening is refused.
      if (state.pendingGate) next.pendingGate = { ...state.pendingGate, seq: event.seq };
      if (event.renewsQuestion && state.pendingDecision)
        next.pendingDecision = { ...state.pendingDecision, seq: event.seq };
      next.input = { ...(state.input as object), ...event.inputPatch } as Input;
      return next;
    }

    case "owner_changed":
      if (event.from !== state.owner)
        throw new InvariantError(
          `The owner is ${state.owner ?? "no one"}, not ${event.from ?? "no one"}. Read the state again before changing it.`,
        );
      next.owner = event.to;
      return next;

    case "signal_received": {
      const dedupKey = `${event.name}:${event.key}`;
      // A repeated delivery changes nothing (the engine skips it before writing; this covers a racing writer).
      if (state.signalKeys[dedupKey] !== undefined) return next;
      if (ownsState) state.signalKeys[dedupKey] = event.seq;
      else next.signalKeys = { ...state.signalKeys, [dedupKey]: event.seq };
      return applySignal(workflow, state, next, event, ownsState);
    }

    default:
      throw new InvariantError(`Unknown event ${(event as { type: string }).type}.`);
  }
}

/** Leaves a gate without approving it: back to an earlier stage (outputs cleared, approvals of the range revoked) or to the end. */
function leaveGate<Input>(
  workflow: Workflow<Input>,
  state: WorkflowState<Input>,
  next: WorkflowState<Input>,
  gateName: string,
  transition: Exclude<GateTransition, { to: "continue" }>,
  text: string | undefined,
  reviews: string | undefined,
): WorkflowState<Input> {
  next.requests = withoutKeys(state.requests, [gateName]);
  if ("discard" in transition) {
    next.status = "discarded";
    next.approvals = withoutKeys(state.approvals, [gateName]);
    return next;
  }
  const from = workflow.indexOf(transition.goto);
  const to = workflow.indexOf(gateName);
  const cleared = transition.clear ?? workflow.stages.slice(from, to).map((stage) => stage.name);
  const previousOutput = state.outputs[reviews ?? transition.goto];
  // The approval of this gate and of any gate inside the cleared range is no longer valid.
  const revoked = [gateName, ...cleared.filter((name) => workflow.stage(name).kind === "gate")];
  next.status = "running";
  next.outputs = withoutKeys(state.outputs, cleared);
  next.attempts = withoutKeys(state.attempts, cleared);
  next.history = withoutKeys(state.history, cleared);
  next.answers = withoutKeys(state.answers, cleared);
  next.approvals = withoutKeys(state.approvals, revoked);
  next.approved = withoutKeys(state.approved, revoked);
  next.rounds = { ...state.rounds, [gateName]: (state.rounds[gateName] ?? 0) + 1 };
  next.feedback =
    text === undefined
      ? state.feedback
      : { ...state.feedback, [transition.goto]: { text, previousOutput } };
  next.currentStage = transition.goto;
  return next;
}

/** What a signal does, by the declared rules. It can only go back, never forward: no stage and no approval is skipped. */
function applySignal<Input>(
  workflow: Workflow<Input>,
  state: WorkflowState<Input>,
  next: WorkflowState<Input>,
  event: Extract<WorkflowEvent, { type: "signal_received" }>,
  ownsState: boolean,
): WorkflowState<Input> {
  const spec = workflow.signals[event.name];
  if (!spec) throw new InvariantError(`The workflow declares no signal "${event.name}".`);
  const over: RunStatus[] = ["done", "discarded"];
  const status = state.isReopenable ? "running" : state.status;
  if (over.includes(status)) return next;
  const rule = spec.rules.find(
    (candidate) =>
      (!candidate.when?.stages || candidate.when.stages.includes(state.currentStage)) &&
      (!candidate.when?.statuses || candidate.when.statuses.includes(status)),
  );
  if (!rule) return next;
  let result = next;
  for (const effect of rule.effects)
    result = applyEffect(workflow, result, effect, event, ownsState);
  if (result.heldRewind?.seq !== event.seq) return result;
  // This signal asked for the held rewind: the engine recognizes copies of it by name and payload.
  const { name, key, payload, seq } = event;
  const signals = [...result.heldRewind.signals, { name, key, payload, seq }];
  return { ...result, heldRewind: { ...result.heldRewind, signals } };
}

function applyEffect<Input>(
  workflow: Workflow<Input>,
  state: WorkflowState<Input>,
  effect: SignalEffect,
  event: Extract<WorkflowEvent, { type: "signal_received" }>,
  ownsState: boolean,
): WorkflowState<Input> {
  if ("attach" in effect) {
    const entry = { name: event.name, key: event.key, payload: event.payload, seq: event.seq };
    if (ownsState) {
      state.context.push(entry);
      return state;
    }
    return { ...state, context: [...state.context, entry] };
  }
  const current = workflow.indexOf(state.currentStage);
  if ("reopen" in effect) {
    const target = workflow.indexOf(effect.reopen);
    return target <= current ? goBack(workflow, state, target, event.isGuarded) : state;
  }
  const gate = workflow.indexOf(effect.invalidate);
  if (gate > current || !state.approvals[effect.invalidate]) return state;
  return goBack(workflow, state, gate, event.isGuarded);
}

/** Goes back to `target`, unless an action on the way ran; while the current one might be running, only remembers where to. */
function goBack<Input>(
  workflow: Workflow<Input>,
  state: WorkflowState<Input>,
  target: number,
  isGuarded: boolean | undefined,
): WorkflowState<Input> {
  const current = workflow.indexOf(state.currentStage);
  if (!canRewind(workflow, state, target, current, isGuarded)) return state;
  if (!isGuarded || state.actionInFlight?.stage !== state.currentStage)
    return rewind(workflow, state, target, current);
  const held = state.heldRewind === null ? target : workflow.indexOf(state.heldRewind.stage);
  const stage = workflow.stages[Math.min(held, target)]?.name as string;
  const signals = state.heldRewind?.signals ?? [];
  return { ...state, heldRewind: { stage, seq: state.lastSeq, signals } };
}

/** Only an attempt that never called `perform`, with no older one unaccounted for, proves the action did not run. */
function afterFailure(
  state: WorkflowState<any>,
  unknown: boolean,
): WorkflowState["actionInFlight"] {
  const flight = state.actionInFlight;
  if (!flight || (!unknown && !flight.uncertain)) return null;
  return { stage: flight.stage, uncertain: true, unresolved: unknown };
}

/** Whether a failure that never called `perform` lets what a signal asked for apply now. */
export function appliesHeldRewind(state: WorkflowState<any>, stage: string): boolean {
  return (
    state.heldRewind !== null &&
    !state.actionInFlight?.uncertain &&
    !Object.hasOwn(state.actionResults, stage)
  );
}

function applyHeldRewind<Input>(
  workflow: Workflow<Input>,
  state: WorkflowState<Input>,
): WorkflowState<Input> {
  const target = workflow.indexOf(state.heldRewind?.stage as string);
  const current = workflow.indexOf(state.currentStage);
  return { ...rewind(workflow, state, target, current), heldRewind: null };
}

/**
 * The key of the current execution of an action, or undefined without an approval. Stable across attempts and processes; a new
 * approval, or a new run of an action that had completed, gives another one.
 */
export function actionIdempotencyKey(
  state: WorkflowState<any>,
  stage: string,
  requires: string,
): string | undefined {
  const approval = state.approvals[requires];
  if (!approval) return undefined;
  const execution = Math.max(approval.seq, state.actionCompletedSeq[stage] ?? 0);
  return `${state.workflow}:${state.runId}:${stage}:${execution}`;
}

/** A completion or a result on record, by presence: an action may return `null` or nothing. */
const hasRun = <Input>(state: WorkflowState<Input>, stage: string): boolean =>
  Object.hasOwn(state.outputs, stage) || Object.hasOwn(state.actionResults, stage);

/** False when an action in the range ran: its effect cannot be undone, so the run is not sent back over it. */
function canRewind<Input>(
  workflow: Workflow<Input>,
  state: WorkflowState<Input>,
  from: number,
  to: number,
  isGuarded: boolean | undefined,
): boolean {
  // An earlier release looked at the output alone, and at its value: kept, so that its logs replay as written.
  return !workflow.stages
    .slice(from, to + 1)
    .some(
      ({ kind, name }) =>
        kind === "action" && (isGuarded ? hasRun(state, name) : state.outputs[name] !== undefined),
    );
}

function rewind<Input>(
  workflow: Workflow<Input>,
  state: WorkflowState<Input>,
  from: number,
  to: number,
): WorkflowState<Input> {
  const names = workflow.stages.slice(from, to + 1).map((stage) => stage.name);
  const gates = workflow.stages
    .slice(from, to + 1)
    .filter((stage) => stage.kind === "gate")
    .map((stage) => stage.name);
  return {
    ...state,
    outputs: withoutKeys(state.outputs, names),
    attempts: withoutKeys(state.attempts, names),
    history: withoutKeys(state.history, names),
    answers: withoutKeys(state.answers, names),
    requests: withoutKeys(state.requests, names),
    actionResults: withoutKeys(state.actionResults, names),
    approvals: withoutKeys(state.approvals, gates),
    approved: withoutKeys(state.approved, gates),
    lastViolations: [],
    currentStage: names[0] as string,
    status:
      state.status === "paused_budget" || state.status === "needs_intervention"
        ? state.status
        : "running",
    isReopenable: undefined,
    pendingGate: null,
    pendingDecision: state.status === "waiting_decision" ? null : state.pendingDecision,
    // Whoever was running what was left behind stops: `lastSeq` is the event that sent the run back.
    driveSeq: state.lastSeq,
  };
}

export function reduceEvents<Input>(
  workflow: Workflow<Input>,
  events: readonly WorkflowEvent[],
): WorkflowState<Input> | null {
  let state: WorkflowState<Input> | null = null;
  for (const event of events) state = applyEvent(workflow, state, event, true);
  return state;
}
