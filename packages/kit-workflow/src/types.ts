import type { CostLedger, FeatureDefaults, Pricing, AiProvider } from "@tropicalhub/kit-ai";
import type { ToolContext, ToolDefinition } from "@tropicalhub/kit-tools";

// The vocabulary of the package: events (the log), the state they reduce to, and the declarations of stages and signals.
// Money is millionths of a US dollar (integers), like in kit-ai.

/** A zod-style object with `parse`, or a plain function. Both must throw on invalid input and return the typed value. */
export type Schema<T> = ((value: unknown) => T) | { parse(value: unknown): T };

export const parseWith = <T>(schema: Schema<T>, value: unknown): T =>
  typeof schema === "function" ? schema(value) : schema.parse(value);

/** What a deterministic check found wrong. `rule` is a stable key; `detail` is for people. */
export interface Violation {
  rule: string;
  detail: string;
}

export type RunStatus =
  | "running"
  | "waiting_gate"
  /** An agent stage asked a typed question (`needs_decision`) and waits for the answer. */
  | "waiting_decision"
  | "paused_budget"
  | "needs_intervention"
  | "done"
  | "discarded";

export type StageKind = "agent" | "action" | "gate" | "check" | "terminal";

/**
 * A human decision. `decision` is a kind the gate declares (`approve`, `reject`, `edit`, `request_changes`, `choose`, ...); the
 * gate's decision schema (a discriminated union) validates the rest. Everything is stored in the log as given.
 */
export interface Decision {
  decision: string;
  decidedBy: string;
  /** Why (a `reject` that loops back asks for it). */
  comment?: string;
  /** What to change (a `request_changes` asks for it). */
  instruction?: string;
  /** The replacement output of an `edit`: it becomes the approved output of the gate. */
  editedOutput?: unknown;
  /** The chosen option ids of a `choose`. */
  selection?: string[];
}

export type InterventionCause =
  | "retries_exhausted"
  | "blocked_external"
  | "rework_limit"
  /** A signal asked to go back while the action might have run: a person checks and resumes. */
  | "signal_held"
  /** The action must not be repeated on its own (it may have run, or says `autoRetry: false`): a person checks and resumes. */
  | "not_retryable"
  | "precheck_failed"
  | "request_failed"
  | "duplicate_call";

/** The way out of an agent stage that cannot go on: what was tried and the exact question for whoever can answer. */
export interface BlockedExternal {
  question: string;
  evidence: string[];
  attempted: string[];
}

/** One failed attempt of a stage, kept so a person who takes over sees what was already tried. */
export interface AttemptRecord {
  attempt: number;
  kind: FailureKind;
  reason: string;
  violations: Violation[];
}

export type FailureKind =
  | "model_error"
  | "invalid_output"
  | "input_error"
  | "check_failed"
  | "action_error";

export interface EventEnvelope {
  runId: string;
  seq: number;
  /** ISO time. */
  at: string;
}

export type EventPayload =
  | { type: "run_started"; workflow: string; input: unknown; version?: string }
  | { type: "stage_started"; stage: string; attempt: number; version?: string }
  | {
      type: "model_called";
      stage: string;
      attempt: number;
      model: string;
      inputTokens: number;
      outputTokens: number;
      costUsdMicros: number;
      /** True when the provider reported no usage and the cost is the estimate. */
      isEstimated?: boolean;
      /** The money was spent by an attempt the run had already moved away from: it counts, and moves nothing. */
      isLate?: boolean;
    }
  | {
      type: "stage_failed";
      /**
       * Action stages only. True: the effect may have happened, so no held signal rewinds on its own. False: this attempt
       * certainly did nothing (`perform` was not called, or threw `ActionNotPerformedError`).
       */
      outcomeUnknown?: boolean;
      stage: string;
      attempt: number;
      kind: FailureKind;
      reason: string;
      violations: Violation[];
    }
  /** `skippedTo` is the stage the run continued at when the stage declares a `skip` that applied; replay follows it. */
  | { type: "stage_completed"; stage: string; output: unknown; skippedTo?: string }
  | {
      type: "action_executed";
      stage: string;
      action: string;
      result: Record<string, unknown>;
      /** The key `perform` received (action stages only). */
      idempotencyKey?: string;
      /**
       * The effect is on record and the stage does not advance by it: it happened after the run had moved on or paused, or the
       * `enrich` of a stage whose `skip.whenEnriched` then failed reported it.
       */
      isLate?: boolean;
    }
  /** The gate opened and waits; `request` is what the person is asked (typed by the gate's request schema). */
  | { type: "gate_opened"; gate: string; request?: unknown }
  /** `endsRun` marks an approval at the last gate, which finishes the run. Logs of 0.1.0 have none: see `isReopenable`. */
  | { type: "gate_decided"; gate: string; decision: Decision; endsRun?: boolean }
  /** The gate did not open: its request is not recommended by whoever built it, so the run took the declared alternative. */
  | { type: "gate_bypassed"; gate: string; request: unknown; reason: string }
  /** An agent stage asked a typed question (`needs_decision`) and the run waits for the answer. */
  | { type: "decision_requested"; stage: string; attempt: number; request: unknown }
  | { type: "decision_answered"; stage: string; decision: Decision }
  | {
      type: "budget_exceeded";
      stage: string;
      scope: "run" | "stage" | "ledger";
      limitUsdMicros: number;
      spentUsdMicros: number;
      reason?: string;
    }
  | {
      type: "intervention_requested";
      stage: string;
      reason: string;
      cause?: InterventionCause;
      /** Set when the stage ended `blocked_external`: what only someone outside can answer. */
      blocked?: BlockedExternal;
    }
  | {
      type: "resumed";
      by: string;
      extraBudgetUsdMicros?: number;
      /** What to do with `heldRewind`: `apply` goes back (the action did not run), `dismiss` keeps going. */
      heldSignal?: "apply" | "dismiss";
    }
  /**
   * The run moved to another version (of the rules it was started under) while paused. `inputPatch` is shallow-merged into the
   * run's input, so what the stages read from now on is what the new version brings; `from` must be the version it was on.
   */
  | {
      type: "version_changed";
      from: string | undefined;
      to: string;
      by: string;
      inputPatch?: Record<string, unknown>;
      /** An open question gets a new identity, so its answer is asked again. Absent in logs of earlier releases. */
      renewsQuestion?: boolean;
    }
  /**
   * The run changed hands: `from` is the owner before (null when it had none), `to` the owner now (null releases it), `by` who asked.
   * Accepted in any status; it never moves the stage, the status or the approvals.
   */
  | { type: "owner_changed"; from: string | null; to: string | null; by: string }
  /** An outside event (a reply, a webhook). `key` makes delivery idempotent; what it does is declared in the workflow. */
  | {
      type: "signal_received";
      name: string;
      key: string;
      payload: unknown;
      /**
       * Never sends the run back over an action that may have run: held while it might be running, dropped once it has a result.
       * Absent in logs of earlier releases, whose signals replay as they applied then: at once.
       */
      isGuarded?: boolean;
    };

export type WorkflowEvent = EventEnvelope & EventPayload;
export type EventType = EventPayload["type"];

export interface CostSummary {
  totalUsdMicros: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  byStage: Record<string, number>;
}

export interface GateApproval {
  decision: Decision;
  seq: number;
}

/** What a signal brought, kept for the next agent stage's input package. */
export interface SignalContext {
  name: string;
  key: string;
  payload: unknown;
  seq: number;
}

export interface WorkflowState<Input = unknown> {
  runId: string;
  workflow: string;
  input: Input;
  version: string | undefined;
  /** Who holds the run (an operator id the consumer chooses), or null. Changed only by `owner_changed`. */
  owner: string | null;
  currentStage: string;
  status: RunStatus;
  /** Only on a `done` run that 0.1.0 approved at its last gate: signals still send it back, as they did there. */
  isReopenable?: boolean | undefined;
  /** The output of every completed stage still standing (a rework clears the ones it sends back over). */
  outputs: Record<string, unknown>;
  /** Attempts made on each stage since it last completed or was resumed. */
  attempts: Record<string, number>;
  /** Approvals still valid for the current work product, by gate. */
  approvals: Record<string, GateApproval>;
  /** What each approved gate approved: the reviewed stage's output, or the edited replacement. */
  approved: Record<string, unknown>;
  actionResults: Record<string, Record<string, unknown>>;
  /** Reviewer feedback waiting for the stage a gate sent the run back to. */
  feedback: Record<string, { text: string; previousOutput: unknown }>;
  lastViolations: Violation[];
  /** Times each gate sent the run back. */
  rounds: Record<string, number>;
  budgetBonusUsdMicros: number;
  cost: CostSummary;
  intervention: {
    stage: string;
    reason: string;
    cause: InterventionCause;
    blocked?: BlockedExternal;
    /** What was tried on the stage before this (its failed attempts). */
    history: AttemptRecord[];
  } | null;
  /** The request each open gate shows (cleared when it is decided). */
  requests: Record<string, unknown>;
  /** The gate waiting for a decision, while `waiting_gate`. `seq` identifies this opening: decide it by that. */
  pendingGate: { gate: string; seq: number } | null;
  /** The question an agent stage waits an answer for, while `waiting_decision`. `seq` identifies the question (its log position): answer it by that. */
  pendingDecision: { stage: string; request: unknown; seq: number } | null;
  /** The answer a `needs_decision` got, for the stage that re-runs with it (cleared when the stage completes). */
  answers: Record<string, { request: unknown; decision: Decision }>;
  /** Failed attempts of the stage in progress (cleared when it completes). */
  history: Record<string, AttemptRecord[]>;
  /** Why a `paused_budget` run stopped. */
  pause: { scope: "run" | "stage" | "ledger"; stage: string } | null;
  /** Signals received and not yet consumed by an agent stage. */
  context: SignalContext[];
  /** Seq of the latest `stage_started`: an agent stage consumes only the signals that came before it. */
  stageStartSeq: number;
  /** Seq of the latest `stage_started` of each stage that ever started (kept through reworks). */
  startedStages: Record<string, number>;
  /**
   * The action stage that started and has no logged result. `uncertain` once an attempt may have run without one (it threw, or a
   * newer one started before it reported); `unresolved` while the latest attempt has neither a definitive report nor a person.
   */
  actionInFlight: { stage: string; uncertain: boolean; unresolved: boolean } | null;
  /**
   * The stage a signal asked to go back to while the action might have run, the seq of the latest signal held and every signal
   * held. It applies on its own only if nothing can have run, is dropped when a result is logged, and otherwise waits for the
   * choice a person makes on `resume`.
   */
  heldRewind: { stage: string; seq: number; signals: readonly SignalContext[] } | null;
  /** Seq of the latest `stage_completed` of each action stage: a later run of it is a new execution with a new key. */
  actionCompletedSeq: Record<string, number>;
  /** Deduplication keys of every signal seen, by `name:key`. */
  signalKeys: Record<string, number>;
  /**
   * The drive epoch: `seq` of the latest event that handed the run to somebody else (a stage start, a resume, a decision, a
   * pause, a way back). Whoever drives holds the epoch of its own last write; once it differs it records only what already
   * happened (`isLate`) and stops.
   */
  driveSeq: number;
  lastSeq: number;
}

/** The limits of one run, resolved per run (they may depend on the run's input). */
export interface WorkflowPolicy {
  /** Attempts of one stage before the run goes to a person. Default 3. */
  maxStageAttempts: number;
  budgets?: { runUsdMicros?: number; stageUsdMicros?: number };
  /**
   * Most times a gate may send the run back before it goes to a person. Absent: a person's decisions are never limited, and a
   * send-back of `requireRecommendation` (which nobody decides) goes to a person once the gate has already sent the run back
   * `maxStageAttempts` times, whoever asked for those.
   */
  maxReworkRounds?: Record<string, number>;
}

export const DEFAULT_POLICY: WorkflowPolicy = { maxStageAttempts: 3 };

// ---- stage declarations ----

export interface StageContext<Input = any> {
  state: WorkflowState<Input>;
  stage: string;
  /** The attempt in progress (1 for the first). */
  attempt: number;
  /** Signal context not yet consumed: append it to the input package when the stage should see it. */
  context: readonly SignalContext[];
}

/** A typed question a person answers: the request and the answer both pass a schema, and the log keeps both. */
export interface DecisionSpec<R = any> {
  request: Schema<R>;
  /** Validates the answer against the request (it may need it: the chosen ids must be among the options). Throw to refuse. */
  decision: (value: unknown, request: R) => Decision;
  /**
   * A request whose `recommendation.verdict` is not `approve` is never put to a person: the run takes the alternative path and the
   * reason goes to the log. Nobody is interrupted for something its author does not recommend.
   */
  requireRecommendation?: boolean;
}

export interface AgentStageSpec<I = any, O = any, Input = any> {
  name: string;
  /** The model's role and rules. */
  system: string;
  input: {
    schema: Schema<I>;
    /** Builds the ONLY thing the model sees besides `system`: the typed package. Nothing else is delivered. */
    build(context: StageContext<Input>): I | Promise<unknown>;
  };
  output: {
    schema: Schema<O>;
    /** Sent to the provider as the answer's JSON schema. */
    jsonSchema?: Record<string, unknown>;
  };
  /** Deterministic check of the output. Violations fail the attempt and feed the next one (`state.lastViolations`). */
  checks?: (output: O, context: StageContext<Input>) => Violation[] | Promise<Violation[]>;
  /**
   * A deterministic side step after a valid output (never a model; NOT behind a gate, so keep it reversible or idempotent):
   * returns the final output and, optionally, an action to record in the log.
   */
  enrich?: (
    output: O,
    context: StageContext<Input>,
  ) => Promise<{ output: unknown; action?: { action: string; result: Record<string, unknown> } }>;
  /**
   * A forward jump declared in advance: when its predicate answers `true` as the stage completes, the run continues at `to` (a
   * later agent, check or gate stage) and the stages in between do not run. `defineWorkflow` refuses a jump over a gate or action
   * that guards anything not jumped (a gate target may not review a jumped stage either), and a way back into the middle of it.
   * Declare ONE synchronous predicate: `when` reads the checked output BEFORE `enrich`, so a failing one leaves no side effect
   * behind; `whenEnriched` reads what `enrich` returned, for a jump that depends on a value only `enrich` knows. When that one
   * fails, the action `enrich` reported stays in the log, marked late, and `resume` runs `enrich` again, as a rework or a reopen does:
   * the later run must replace what the earlier one left (the same branch or draft, updated). A key that turns the second call
   * into a no-op would drop the newer content. The answer is written in the log (`stage_completed.skippedTo`), so
   * replay never asks again.
   */
  skip?: { to: string } & (
    | { when: (output: O, state: WorkflowState<Input>) => boolean; whenEnriched?: never }
    | { when?: never; whenEnriched: (output: unknown, state: WorkflowState<Input>) => boolean }
  );
  /**
   * Turns the answer into a union, so a stage never has to fake an output: `resolved` (with `output`), `needs_decision` (a typed
   * request, answered through `engine.answer`) or `blocked_external` (what was tried and the exact question). Declare which of the
   * last two this stage may use.
   */
  outcomes?: { needsDecision?: DecisionSpec; blockedExternal?: boolean };
  tools?: readonly ToolDefinition[];
  toolContext?: (context: StageContext<Input>) => ToolContext;
  /** Model calls of a tool loop. Default 4. */
  maxSteps?: number;
  /** Overrides the engine's model for this stage. */
  model?: string;
  maxOutputTokens?: number;
  temperature?: number;
}

/** What an action stage gets on top of the stage context. */
export interface ActionContext<Input = any> extends StageContext<Input> {
  /**
   * The same for every attempt of this execution, in any process, after a crash or a resume; new after a new approval of the gate,
   * or when a rework runs a completed action again. Hand it to the external system so a repeated call does nothing twice.
   */
  idempotencyKey: string;
}

export interface ActionStageSpec<Input = any> {
  name: string;
  /** The gate whose approval must be in the log before this stage may start, run or complete. */
  requires: string;
  /** Deterministic pre-check; a violation sends the run to a person at once (retrying cannot fix it). */
  precheck?: (context: ActionContext<Input>) => Violation[] | Promise<Violation[]>;
  /**
   * The one external write. Its result is logged before the stage completes and a logged result is never performed again. A crash
   * or a lost worker between the write and the log calls it again (at least once): pass `context.idempotencyKey` on. A thrown
   * error means the outcome is unknown; `ActionNotPerformedError` states that nothing happened in this attempt, and
   * `ActionNotRetryableError` that only a person may run it again.
   */
  perform(
    context: ActionContext<Input>,
  ): Promise<{ action: string; result: Record<string, unknown> }>;
  /**
   * `false`: the engine never calls `perform` again on its own. Any failure of it (`ActionNotPerformedError` included), and an
   * attempt that never reported (dead process, lost lease, log that could not be written), goes to a person; only `resume` runs
   * it again. Default true.
   */
  autoRetry?: boolean;
}

/** What a gate does with a decision. */
export type GateTransition =
  /** Go on to the next stage. */
  | { to: "continue" }
  /** Send the run back to `goto`, clearing the outputs from there up to the gate (or exactly `clear`). */
  | { goto: string; clear?: readonly string[]; feedback?: "comment" | "instruction" }
  /** End the run without finishing it (status `discarded`). */
  | { discard: true };

export interface GateSpec<Input = any> {
  name: string;
  /** The stage whose output the gate approves (`approve`) or replaces (`edit`). */
  reviews?: string;
  /** What the person is asked: built when the gate opens, validated by the schema, stored in `gate_opened` and in `state.requests`. */
  request?: {
    schema: Schema<any>;
    build(context: { state: WorkflowState<Input> }): unknown | Promise<unknown>;
  };
  /** Validates the decision (a discriminated union on `decision`), given the request it answers. Refusals are `DecisionInvalidError`. */
  decision?: (value: Decision, request: any) => Decision;
  /** Open the gate only when the request recommends approving (`request.recommendation.verdict`). Needs `request` and `onNotRecommended`. */
  requireRecommendation?: boolean;
  /** Where a not-recommended request goes instead of a person: back to an earlier stage, or the end. Never forward. */
  onNotRecommended?: Exclude<GateTransition, { to: "continue" }>;
  /** What each decision kind does. A kind that is not here is refused (`decision_not_allowed`). */
  decisions: Record<string, GateTransition>;
  /** Checks the replacement output of an `edit`; violations refuse the decision. */
  validate?: (
    editedOutput: unknown,
    context: { state: WorkflowState<Input> },
  ) => Violation[] | Promise<Violation[]>;
}

export interface CheckStageSpec<Input = any> {
  name: string;
  /** A deterministic validator over the run so far. Violations fail the attempt (bounded retries, then a person). */
  check: (context: StageContext<Input>) => Violation[] | Promise<Violation[]>;
}

export type StageDeclaration =
  | ({ kind: "agent" } & AgentStageSpec)
  | ({ kind: "action" } & ActionStageSpec)
  | ({ kind: "gate" } & GateSpec)
  | ({ kind: "check" } & CheckStageSpec)
  | { kind: "terminal"; name: string };

// ---- signals ----

/** What a signal does to the run. It never skips a stage or an approval. */
export type SignalEffect =
  /** Keep the signal for the next agent stage's input package (`context.context`); consumed when an agent stage completes. */
  | { attach: true }
  /** Go back to an earlier agent or check stage, clearing the outputs from there on and revoking the gates in between. */
  | { reopen: string }
  /** Revoke the approval of a gate: the run returns to that gate and needs a fresh decision. Ignored once an action behind it ran. */
  | { invalidate: string };

export interface SignalRule {
  /** Applies only in these stages / statuses (absent: always). The first matching rule wins. */
  when?: { stages?: readonly string[]; statuses?: readonly RunStatus[] };
  effects: readonly SignalEffect[];
}

export interface SignalSpec<P = unknown> {
  payload: Schema<P>;
  rules: readonly SignalRule[];
  /**
   * For a signal that restates something your code read (a refusal, a status) and may be sent again under a new key: while one
   * with the same parsed payload is held in `state.heldRewind`, another writes nothing (`duplicate: true`) and its key is not
   * remembered. Leave it off for outside events: by default every new key is a new event.
   */
  collapseHeldCopies?: boolean;
}

export interface WorkflowDeclaration<Input = any> {
  key: string;
  stages: readonly StageDeclaration[];
  /** Validates the input at `start`. */
  input?: Schema<Input>;
  /** Defaults for runs whose engine has no `policy` hook. */
  policy?: Partial<WorkflowPolicy>;
  signals?: Record<string, SignalSpec>;
  /** Registers the workflow's feature switch in the cost ledger (needed when the engine is given a `ledger`). */
  ledger?: FeatureDefaults;
}

export interface Workflow<Input = any> {
  readonly key: string;
  /** Declared stages in order, plus the implicit terminal `done`. */
  readonly stages: readonly StageDeclaration[];
  readonly signals: Readonly<Record<string, SignalSpec>>;
  readonly policy: WorkflowPolicy;
  readonly ledger: FeatureDefaults | undefined;
  parseInput(value: unknown): Input;
  indexOf(stage: string): number;
  stage(name: string): StageDeclaration;
  next(stage: string): string | null;
}

export const DONE = "done";

// ---- engine dependencies ----

export interface EngineDeps<Input = any> {
  workflow: Workflow<Input>;
  store: import("./store.ts").EventStore;
  /** The model provider of kit-ai (the gateway one in production, the fake in tests). Needed when any stage is an agent. */
  provider?: AiProvider;
  pricing?: Pricing;
  /** Optional extra guard: every model call is reserved and settled here too (ceilings, switch, rate limits). */
  ledger?: CostLedger;
  /** Model per agent stage, or one for all. A stage's own `model` wins. Default: the provider's default. */
  models?: string | Record<string, string>;
  /** Limits of one run; default the workflow's `policy`. */
  policy?: (state: WorkflowState<Input>) => Partial<WorkflowPolicy>;
  now?: () => Date;
  maxOutputTokens?: number;
  /** Records the content of every model call and tool run, with the context locked at the start, for evals (`readTranscript`). Off by default. */
  transcript?: import("./transcript.ts").TranscriptConfig<Input>;
  /** After `start`, `decide`, `resume` and `signal`, keep running until the next pause. Default true; false hands each step to a queue. */
  autoAdvance?: boolean;
}
