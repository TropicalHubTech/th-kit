import {
  defaultPricing,
  estimateLoopCostMicros,
  extractJsonObject,
  runToolLoop,
  type CompletionRequest,
  type LoopCall,
} from "@tropicalhub/kit-ai";
import {
  ActionNotPerformedError,
  ActionNotRetryableError,
  ApprovalRequiredError,
  BudgetStillExceededError,
  ConcurrencyError,
  DecisionAlreadyAnsweredError,
  DecisionInvalidError,
  DecisionNotAllowedError,
  DecisionNotOpenError,
  GateNotOpenError,
  HeldSignalError,
  InvariantError,
  NotResumableError,
  OwnerConflictError,
  VersionChangeNotAllowedError,
  RunAlreadyExistsError,
  RunNotFoundError,
  SignalInvalidError,
  UnknownSignalError,
  WorkflowDeclarationError,
} from "./errors.ts";
import { actionIdempotencyKey, appliesHeldRewind, applyEvent, reduceEvents } from "./reducer.ts";
import { appendValidated } from "./store.ts";
import {
  parseWith,
  type EngineDeps,
  type BlockedExternal,
  type Decision,
  type EventPayload,
  type FailureKind,
  type InterventionCause,
  type StageContext,
  type StageDeclaration,
  type Violation,
  type WorkflowEvent,
  type WorkflowPolicy,
  type WorkflowState,
} from "./types.ts";

export interface RunView<Input> {
  state: WorkflowState<Input>;
  events: WorkflowEvent[];
}

export interface SignalInput {
  name: string;
  /** Deduplication key: the same `name` and `key` is applied once, however many times it is delivered. See also `signal`. */
  key: string;
  payload: unknown;
}

export interface ResumeInput {
  by: string;
  extraBudgetUsdMicros?: number;
  /**
   * Required on a paused run while `state.heldRewind` is set: `apply` goes back (the action did not run), `dismiss` keeps going.
   * `seq` is the `state.heldRewind.seq` the person saw: a signal held since refuses the answer.
   */
  heldSignal?: { choice: "apply" | "dismiss"; seq: number };
}

export interface WorkflowEngine<Input = unknown> {
  readonly workflow: EngineDeps<Input>["workflow"];
  /** False when each step is handed to a queue (`@tropicalhub/kit-workflow/queue`). */
  readonly autoAdvance: boolean;
  /** Creates the run (its first event) and, with `autoAdvance`, runs until the first pause. */
  start(input: { runId: string; input: unknown; version?: string }): Promise<WorkflowState<Input>>;
  /** Runs until the run pauses (gate, budget, intervention) or ends. */
  advance(runId: string): Promise<WorkflowState<Input>>;
  /** Runs exactly one transition (open a gate, one attempt of one stage). The unit of work of a queue job. */
  step(runId: string): Promise<WorkflowState<Input>>;
  /**
   * A human decision at the open gate. Validated, appended, then the run continues. Pass `requestSeq` (`state.pendingGate.seq`, the
   * opening the person saw): if the gate was reopened since, with other content, it throws `GateNotOpenError` and writes nothing.
   * Always pass it from a UI or an API. Writes by others that leave the same question open (an owner, an attached signal) are
   * absorbed; a version change counts as a new opening, so the person looks again.
   */
  decide(
    runId: string,
    gate: string,
    decision: Decision,
    options?: { requestSeq?: number },
  ): Promise<WorkflowState<Input>>;
  /**
   * Answers the question of an agent stage that ended `needs_decision`; the stage runs again with the answer in `state.answers`.
   * Pass `requestSeq` (`state.pendingDecision.seq`) to name the question: the first answer wins, a repeat throws
   * `DecisionAlreadyAnsweredError` and another question than the open one `DecisionNotOpenError`, both without writing. Without it
   * the answer goes to whatever question is open now, so a late repeat could answer the next one: always pass it from a UI or an API.
   */
  answer(
    runId: string,
    decision: Decision,
    options?: { requestSeq?: number },
  ): Promise<WorkflowState<Input>>;
  /**
   * Continues a paused, stuck or interrupted run. State comes only from the log. With a held signal (`state.heldRewind`) the
   * person checks the external system first and answers with `heldSignal`; `HeldSignalError` otherwise. The same answer by the
   * same person repeated while the run is running is accepted and writes nothing (the first call may have stopped after writing).
   */
  resume(runId: string, input: ResumeInput): Promise<WorkflowState<Input>>;
  /**
   * Moves a paused run to another version and shallow-merges `inputPatch` into its input (validated with the workflow's `input`
   * schema before anything is written). Records `version_changed` with who asked. Refused while a step may be in flight and
   * after the run ended (`VersionChangeNotAllowedError`). It never runs a step: the run stays as paused as it was.
   */
  changeVersion(
    runId: string,
    input: { version: string; by: string; inputPatch?: Record<string, unknown> },
  ): Promise<WorkflowState<Input>>;
  /**
   * Gives the run to `to` (null releases it), recording `owner_changed` with who asked. Any status. With `expectedOwner`, a
   * different current owner throws `OwnerConflictError` and writes nothing (a claim is `expectedOwner: null`). Already held by `to`:
   * nothing is written. Never runs or queues a step.
   */
  assign(
    runId: string,
    input: { to: string | null; by: string; expectedOwner?: string | null },
  ): Promise<WorkflowState<Input>>;
  /**
   * Records an outside event. The same `name` and `key` twice changes nothing (`duplicate: true`); every new `key` is a new
   * event. A signal declared with `collapseHeldCopies` also writes nothing for a copy (same `name` and parsed payload, any key)
   * of one held in `state.heldRewind`, unless it now asks to go further back or would attach something new.
   */
  signal(
    runId: string,
    signal: SignalInput,
  ): Promise<{ state: WorkflowState<Input>; duplicate: boolean }>;
  /**
   * Runs an action stage now. It re-reads the log and checks the gate's approval itself, so calling it directly (outside the
   * runner) cannot skip a gate: the second layer behind the reducer.
   */
  executeAction(runId: string, stage: string): Promise<WorkflowState<Input>>;
  getView(runId: string): Promise<RunView<Input>>;
  listRuns(): Promise<WorkflowState<Input>[]>;
  /** Calls `listener` with every event right after it was stored. Returns the function that unsubscribes. A throwing listener never breaks the run. */
  subscribe(listener: (event: WorkflowEvent) => void): () => void;
}

const MAX_STEPS = 200;
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
const DEFAULT_TOOL_STEPS = 4;
/** A write that must still happen is retried on conflict. Each conflict means someone else wrote, so this only stops a broken store. */
const CONFLICT_ATTEMPTS = 50;

/** One run of a stage, as this executor started it. */
interface Attempt {
  stage: string;
  attempt: number;
  startSeq: number;
}

/** False once the run paused, moved away, reopened the stage or started a newer attempt of it: the outcome no longer counts. */
const isLive = (state: WorkflowState<any>, running: Attempt): boolean =>
  state.status === "running" &&
  state.currentStage === running.stage &&
  state.stageStartSeq === running.startSeq &&
  state.attempts[running.stage] === running.attempt;

/** A later `stage_started`, or a `resume` past the attempt (it restarts the count), is someone else's: they drive from there. */
const wasReplaced = (state: WorkflowState<any>, mine: Attempt): boolean =>
  state.stageStartSeq !== mine.startSeq ||
  (state.currentStage === mine.stage && state.attempts[mine.stage] === 0);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** JSON with sorted keys: a store may give an object back with its keys in another order. */
const canonicalJson = (value: unknown): string | undefined =>
  JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
      : entry,
  );

/**
 * Whether a delivery copies (same name and payload) a signal already held and would add nothing: no other target, nothing new
 * to attach. Writing it would only grow the log and make the answer of whoever is deciding stale.
 */
function isHeldCopy<Input>(
  workflow: EngineDeps<Input>["workflow"],
  state: WorkflowState<Input>,
  signal: SignalInput,
  at: string,
): boolean {
  if (!state.heldRewind || !workflow.signals[signal.name]?.collapseHeldCopies) return false;
  const content = canonicalJson(signal.payload);
  const isSame = (other: { name: string; payload: unknown }) =>
    other.name === signal.name && canonicalJson(other.payload) === content;
  if (!state.heldRewind.signals.some(isSame)) return false;
  const after = applyEvent(workflow, state, {
    type: "signal_received",
    ...signal,
    runId: state.runId,
    seq: state.lastSeq + 1,
    at,
  });
  return (
    after.heldRewind?.stage === state.heldRewind.stage &&
    (after.context.length === state.context.length || state.context.some(isSame))
  );
}

/** The budget the run has run past before the next call, or null. Limits move up with the budget added on resume. */
export function findBudgetBreach(
  state: Pick<WorkflowState, "cost" | "budgetBonusUsdMicros">,
  policy: WorkflowPolicy,
  stage: string,
): { scope: "run" | "stage"; limitUsdMicros: number; spentUsdMicros: number } | null {
  const { runUsdMicros, stageUsdMicros } = policy.budgets ?? {};
  const bonus = state.budgetBonusUsdMicros;
  if (runUsdMicros !== undefined && state.cost.totalUsdMicros >= runUsdMicros + bonus)
    return {
      scope: "run",
      limitUsdMicros: runUsdMicros + bonus,
      spentUsdMicros: state.cost.totalUsdMicros,
    };
  const stageSpent = state.cost.byStage[stage] ?? 0;
  if (stageUsdMicros !== undefined && stageSpent >= stageUsdMicros + bonus)
    return { scope: "stage", limitUsdMicros: stageUsdMicros + bonus, spentUsdMicros: stageSpent };
  return null;
}

type AgentSpec = Extract<StageDeclaration, { kind: "agent" }>;

/** The provider-facing answer schema of a stage with outcomes: one object whose `outcome` says which fields follow. */
function outcomeJsonSchema(spec: AgentSpec): Record<string, unknown> {
  const outcomes = [
    "resolved",
    ...(spec.outcomes?.needsDecision ? ["needs_decision"] : []),
    ...(spec.outcomes?.blockedExternal ? ["blocked_external"] : []),
  ];
  const strings = { type: "array", items: { type: "string" } };
  return {
    type: "object",
    properties: {
      outcome: { enum: outcomes },
      output: spec.output.jsonSchema ?? { type: "object" },
      request: { type: "object" },
      question: { type: "string" },
      evidence: strings,
      attempted: strings,
    },
    required: ["outcome"],
  };
}

type Outcome =
  | { kind: "resolved"; output: unknown }
  | { kind: "needs_decision"; request: unknown }
  | { kind: "blocked"; blocked: BlockedExternal };

function parseOutcome(spec: AgentSpec, value: unknown): Outcome {
  const envelope = value as Record<string, unknown>;
  const stringsOf = (field: string): string[] => {
    const list = envelope[field];
    if (!Array.isArray(list) || list.some((entry) => typeof entry !== "string"))
      throw new Error(`"${field}" must be a list of strings`);
    return list as string[];
  };
  switch (envelope.outcome) {
    case "resolved":
      return { kind: "resolved", output: parseWith(spec.output.schema, envelope.output) };
    case "needs_decision": {
      if (!spec.outcomes?.needsDecision)
        throw new Error(
          'This stage cannot end "needs_decision"; answer "resolved" or "blocked_external".',
        );
      return {
        kind: "needs_decision",
        request: parseWith(spec.outcomes.needsDecision.request, envelope.request),
      };
    }
    case "blocked_external": {
      if (!spec.outcomes?.blockedExternal)
        throw new Error('This stage cannot end "blocked_external".');
      if (typeof envelope.question !== "string" || envelope.question.trim() === "")
        throw new Error('"blocked_external" needs the exact question for whoever can answer');
      return {
        kind: "blocked",
        blocked: {
          question: envelope.question,
          evidence: stringsOf("evidence"),
          attempted: stringsOf("attempted"),
        },
      };
    }
    default:
      throw new Error('The answer needs "outcome": resolved, needs_decision or blocked_external.');
  }
}

/** Builds the engine: the runner that moves a run through its declared stages, writing only validated events. */
export function createWorkflowEngine<Input = unknown>(
  deps: EngineDeps<Input>,
): WorkflowEngine<Input> {
  const { workflow, store } = deps;
  const now = deps.now ?? (() => new Date());
  const pricing = deps.pricing ?? defaultPricing;
  const autoAdvance = deps.autoAdvance ?? true;
  const hasAgent = workflow.stages.some((stage) => stage.kind === "agent");
  if (hasAgent && !deps.provider)
    throw new WorkflowDeclarationError(
      `createWorkflowEngine("${workflow.key}"): the workflow has agent stages but no provider. Pass provider: a kit-ai provider (createFakeProvider() in tests).`,
    );
  if (deps.ledger && !workflow.ledger)
    throw new WorkflowDeclarationError(
      `createWorkflowEngine("${workflow.key}"): a ledger was given but the workflow declares none. Add ledger: { enabled, monthlyCeilingUsdMicros, ... } to defineWorkflow.`,
    );

  const listeners = new Set<(event: WorkflowEvent) => void>();
  const locks = new Map<string, Promise<unknown>>();
  let ledgerReady: Promise<void> | undefined;

  const policyOf = (state: WorkflowState<Input>): WorkflowPolicy => ({
    ...workflow.policy,
    ...deps.policy?.(state),
  });

  async function withLock<T>(runId: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(runId) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    locks.set(runId, tail);
    try {
      return await run;
    } finally {
      if (locks.get(runId) === tail) locks.delete(runId);
    }
  }

  async function load(runId: string): Promise<WorkflowState<Input>> {
    const state = reduceEvents(workflow, await store.load(runId));
    if (!state) throw new RunNotFoundError(runId);
    return state;
  }

  async function commit(
    state: WorkflowState<Input> | null,
    runId: string,
    payloads: EventPayload[],
  ): Promise<WorkflowState<Input>> {
    const written = await appendValidated(workflow, store, runId, payloads, state, now);
    for (const event of written.events)
      for (const listener of listeners)
        try {
          listener(event);
        } catch {
          // an observer must never break the run
        }
    return written.state;
  }

  const context = (
    state: WorkflowState<Input>,
    stage: string,
    attempt: number,
  ): StageContext<Input> => ({ state, stage, attempt, context: state.context });

  /** Appends before anything happened in the world: null means the log moved, so the step must be looked at again. */
  async function commitBeforeEffect(
    state: WorkflowState<Input>,
    payloads: EventPayload[],
  ): Promise<WorkflowState<Input> | null> {
    try {
      return await commit(state, state.runId, payloads);
    } catch (error) {
      if (error instanceof ConcurrencyError) return null;
      throw error;
    }
  }

  /**
   * Appends what followed something that already happened (a model call, an external effect). Another writer never makes it
   * lost: on a conflict the log is read again and `next` says what still holds on the newer state.
   */
  async function record(
    state: WorkflowState<Input>,
    next: (fresh: WorkflowState<Input>) => EventPayload[],
  ): Promise<WorkflowState<Input>> {
    let fresh = state;
    for (let attempt = 1; ; attempt++) {
      const payloads = next(fresh);
      if (payloads.length === 0) return fresh;
      try {
        return await commit(fresh, fresh.runId, payloads);
      } catch (error) {
        if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
        fresh = await load(fresh.runId);
      }
    }
  }

  function failStage(
    state: WorkflowState<Input>,
    running: Attempt,
    failure: {
      kind: FailureKind;
      reason: string;
      violations?: Violation[];
      forceIntervention?: boolean;
      cause?: InterventionCause;
      outcomeUnknown?: boolean;
    },
  ): Promise<WorkflowState<Input>> {
    return record(state, (fresh) => {
      if (!isLive(fresh, running)) return [];
      const payloads: EventPayload[] = [
        {
          type: "stage_failed",
          stage: running.stage,
          attempt: running.attempt,
          kind: failure.kind,
          reason: failure.reason,
          violations: failure.violations ?? [],
          ...(failure.outcomeUnknown === undefined
            ? {}
            : { outcomeUnknown: failure.outcomeUnknown }),
        },
      ];
      const goesBack = !failure.outcomeUnknown && appliesHeldRewind(fresh, running.stage);
      const exhausted = running.attempt >= policyOf(fresh).maxStageAttempts;
      // A call that may not repeat on its own waits for a person also when the held signal applies now.
      const forbidden = failure.cause === "not_retryable";
      if (forbidden || (!goesBack && (exhausted || failure.forceIntervention)))
        payloads.push({
          type: "intervention_requested",
          stage: goesBack ? (fresh.heldRewind?.stage as string) : running.stage,
          reason: `Stage "${running.stage}" failed: ${failure.reason}`,
          // Whoever resumes must know first that a signal is waiting on this action.
          cause:
            fresh.heldRewind !== null && !goesBack
              ? "signal_held"
              : (failure.cause ??
                (failure.forceIntervention ? "precheck_failed" : "retries_exhausted")),
        });
      return payloads;
    });
  }

  async function begin(
    state: WorkflowState<Input>,
    stage: string,
  ): Promise<{ state: WorkflowState<Input>; running: Attempt } | null> {
    const attempt = (state.attempts[stage] ?? 0) + 1;
    const started = await commitBeforeEffect(state, [
      {
        type: "stage_started",
        stage,
        attempt,
        ...(state.version !== undefined ? { version: state.version } : {}),
      },
    ]);
    if (!started) return null;
    const running = { stage, attempt, startSeq: started.lastSeq };
    opened.set(state, running);
    return { state: started, running };
  }

  async function ensureLedger(): Promise<void> {
    if (!deps.ledger || !workflow.ledger) return;
    ledgerReady ??= deps.ledger.ensure(workflow.key, workflow.ledger);
    await ledgerReady;
  }

  async function runAgent(
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "agent" }>,
  ): Promise<WorkflowState<Input> | null> {
    const stage = spec.name;
    const breach = findBudgetBreach(state, policyOf(state), stage);
    if (breach) return commitBeforeEffect(state, [{ type: "budget_exceeded", stage, ...breach }]);

    const started = await begin(state, stage);
    if (!started) return null;
    let current = started.state;
    const { running } = started;
    const { attempt } = running;
    const stageContext = context(current, stage, attempt);

    let input: unknown;
    try {
      input = parseWith(spec.input.schema, await spec.input.build(stageContext));
    } catch (error) {
      return failStage(current, running, {
        kind: "input_error",
        reason: `Could not build the stage input: ${messageOf(error)}`,
      });
    }

    const provider = deps.provider as NonNullable<EngineDeps["provider"]>;
    const models = deps.models;
    const model =
      spec.model ??
      (typeof models === "string" ? models : models?.[stage]) ??
      provider.defaultModel;
    const userText = JSON.stringify(input);
    const maxOutputTokens =
      spec.maxOutputTokens ?? deps.maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS;
    const tools = spec.tools ?? [];
    const maxSteps = tools.length > 0 ? (spec.maxSteps ?? DEFAULT_TOOL_STEPS) : 1;
    const request: CompletionRequest = {
      model,
      system: spec.system,
      messages: [{ role: "user", content: userText }],
      schemaName: stage,
      schema: spec.outcomes
        ? outcomeJsonSchema(spec)
        : (spec.output.jsonSchema ?? { type: "object" }),
      maxOutputTokens,
      temperature: spec.temperature ?? 0,
      ...(tools.length > 0
        ? {
            tools: tools.map(({ name, description, inputSchema }) => ({
              name,
              description,
              inputSchema: inputSchema as Record<string, unknown>,
            })),
          }
        : {}),
    };

    let usageId: string | undefined;
    let budgetMicros = Number.MAX_SAFE_INTEGER;
    if (deps.ledger) {
      await ensureLedger();
      const characters = spec.system.length + userText.length;
      budgetMicros = estimateLoopCostMicros(model, characters, maxOutputTokens, maxSteps, pricing);
      const reserved = await deps.ledger.reserve({
        featureKey: workflow.key,
        reference: `${state.runId}:${current.lastSeq}`,
        scope: state.runId,
        subject: null,
        model,
        estimatedMicros: budgetMicros,
        requireEnabled: true,
      });
      if (!reserved.ok) {
        if (reserved.reason === "duplicate")
          return failStage(current, running, {
            kind: "model_error",
            reason:
              "A call with this reference was already reserved in the cost ledger and may have been charged. Check the ledger, then resume.",
            forceIntervention: true,
            cause: "duplicate_call",
          });
        return record(current, (fresh) =>
          isLive(fresh, running)
            ? [
                {
                  type: "budget_exceeded",
                  stage,
                  scope: "ledger",
                  limitUsdMicros: 0,
                  spentUsdMicros: fresh.cost.totalUsdMicros,
                  reason: `The cost ledger refused the call (${reserved.reason}).`,
                },
              ]
            : [],
        );
      }
      usageId = reserved.usageId;
    }

    const calls: LoopCall[] = [];
    const result = await runToolLoop({
      provider,
      request,
      tools,
      toolContext: spec.toolContext?.(stageContext) ?? { principal: null },
      maxSteps,
      budgetMicros,
      pricing,
      onCall: (call) => calls.push(call),
    });
    try {
      // The money is spent: these reach the log even if the run has moved on meanwhile.
      current = await record(current, (fresh) =>
        calls.map((call) => ({
          type: "model_called" as const,
          stage,
          attempt,
          model: call.model,
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          costUsdMicros: call.costMicros,
          ...(call.isEstimated ? { isEstimated: true } : {}),
          ...(isLive(fresh, running) ? {} : { isLate: true }),
        })),
      );
    } finally {
      if (usageId !== undefined)
        await deps.ledger?.settle(usageId, {
          outcome: result.ok ? "ok" : "failed",
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          costUsdMicros: result.costMicros,
        });
    }
    // Superseded (a signal reopened the stage, someone paused the run): nothing built from this answer is used.
    if (!isLive(current, running)) return current;
    if (!result.ok)
      return failStage(current, running, {
        kind: "model_error",
        reason:
          result.reason === "provider"
            ? `The model provider failed (${result.providerCode ?? "unavailable"}).`
            : `The model call loop stopped: ${result.reason}.`,
      });

    let output: unknown;
    try {
      const parsed = extractJsonObject(result.content);
      if (spec.outcomes) {
        const outcome = parseOutcome(spec, parsed);
        if (outcome.kind === "blocked")
          return record(current, (fresh) =>
            isLive(fresh, running)
              ? [
                  {
                    type: "intervention_requested",
                    stage,
                    reason: outcome.blocked.question,
                    cause: "blocked_external",
                    blocked: outcome.blocked,
                  },
                ]
              : [],
          );
        if (outcome.kind === "needs_decision") {
          const asks = spec.outcomes.needsDecision as NonNullable<
            NonNullable<typeof spec.outcomes>["needsDecision"]
          >;
          const verdict = (
            outcome.request as { recommendation?: { verdict?: string; reason?: string } }
          ).recommendation;
          if (asks.requireRecommendation && verdict?.verdict !== "approve")
            return failStage(current, running, {
              kind: "check_failed",
              reason: "The stage asked for a decision it does not recommend.",
              violations: [
                {
                  rule: "not_recommended",
                  detail: `Do not ask a person to approve what you do not recommend (${verdict?.reason ?? "no recommendation given"}). Take another path or say you are blocked.`,
                },
              ],
            });
          return record(current, (fresh) =>
            isLive(fresh, running)
              ? [{ type: "decision_requested", stage, attempt, request: outcome.request }]
              : [],
          );
        }
        output = outcome.output;
      } else output = parseWith(spec.output.schema, parsed);
    } catch (error) {
      return failStage(current, running, { kind: "invalid_output", reason: messageOf(error) });
    }

    const checkContext = context(current, stage, attempt);
    let violations: Violation[];
    try {
      violations = (await spec.checks?.(output, checkContext)) ?? [];
    } catch (error) {
      return failStage(current, running, { kind: "action_error", reason: messageOf(error) });
    }
    if (violations.length > 0)
      return failStage(current, running, {
        kind: "check_failed",
        reason: `The output failed the checks: ${violations.map((entry) => entry.rule).join(", ")}.`,
        violations,
      });

    let effect: Extract<EventPayload, { type: "action_executed" }> | undefined;
    if (spec.enrich) {
      try {
        const enriched = await spec.enrich(output, checkContext);
        output = enriched.output;
        if (enriched.action) effect = { type: "action_executed", stage, ...enriched.action };
      } catch (error) {
        return failStage(current, running, { kind: "action_error", reason: messageOf(error) });
      }
    }
    return record(current, (fresh) => {
      if (!isLive(fresh, running)) return effect ? [{ ...effect, isLate: true }] : [];
      return [...(effect ? [effect] : []), { type: "stage_completed", stage, output }];
    });
  }

  async function runCheck(
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "check" }>,
  ): Promise<WorkflowState<Input> | null> {
    const started = await begin(state, spec.name);
    if (!started) return null;
    const { state: current, running } = started;
    let violations: Violation[];
    try {
      violations = await spec.check(context(current, spec.name, running.attempt));
    } catch (error) {
      return failStage(current, running, { kind: "action_error", reason: messageOf(error) });
    }
    if (violations.length > 0)
      return failStage(current, running, {
        kind: "check_failed",
        reason: `The check failed: ${violations.map((entry) => entry.rule).join(", ")}.`,
        violations,
      });
    return record(current, (fresh) =>
      isLive(fresh, running)
        ? [{ type: "stage_completed", stage: spec.name, output: { passed: true } }]
        : [],
    );
  }

  async function runAction(
    initial: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "action" }>,
  ): Promise<WorkflowState<Input> | null> {
    // Second layer: the approval is read from the log state, not trusted from the caller.
    if (!initial.approvals[spec.requires])
      throw new ApprovalRequiredError(spec.name, spec.requires);
    if (initial.currentStage !== spec.name || initial.status !== "running")
      throw new InvariantError(
        `Stage "${spec.name}" cannot run now (current stage: "${initial.currentStage}", status: ${initial.status}).`,
      );
    // An earlier attempt may have run and something says not to repeat it: performing again is a person's call.
    const blocked =
      initial.actionResults[spec.name] !== undefined
        ? undefined
        : initial.heldRewind !== null
          ? "signal_held"
          : spec.autoRetry === false && initial.actionInFlight?.unresolved
            ? "not_retryable"
            : undefined;
    if (blocked)
      return commitBeforeEffect(initial, [
        {
          type: "intervention_requested",
          stage: spec.name,
          reason: `"${spec.name}" might already have run. Check the external system, then resume to run it with the same idempotency key.`,
          cause: blocked,
        },
      ]);
    const started = await begin(initial, spec.name);
    if (!started) return null;
    const { state, running } = started;
    const stands = (fresh: WorkflowState<Input>) =>
      fresh.status === "running" && fresh.currentStage === spec.name;

    const failAction = (error: unknown, called: boolean) => {
      const notRetryable = error instanceof ActionNotRetryableError;
      const forbidsRepeat = notRetryable || (called && spec.autoRetry === false);
      // A call that threw may still have reached the other side, unless it says nothing did.
      const mayHaveRun = notRetryable || (called && !(error instanceof ActionNotPerformedError));
      return failStage(state, running, {
        kind: "action_error",
        reason: messageOf(error),
        outcomeUnknown: mayHaveRun,
        ...(forbidsRepeat ? { forceIntervention: true, cause: "not_retryable" as const } : {}),
      });
    };

    let current = state;
    // A logged result is the proof the effect happened: it is neither prechecked nor performed again.
    if (!state.actionResults[spec.name]) {
      const idempotencyKey = actionIdempotencyKey(state, spec.name, spec.requires) as string;
      const actionContext = { ...context(state, spec.name, running.attempt), idempotencyKey };
      let violations: Violation[];
      try {
        violations = (await spec.precheck?.(actionContext)) ?? [];
      } catch (error) {
        return failAction(error, false);
      }
      if (violations.length > 0)
        return failStage(state, running, {
          kind: "check_failed",
          reason: `The action cannot run: ${violations.map((entry) => entry.detail).join(" ")}`,
          violations,
          forceIntervention: true,
          outcomeUnknown: false,
        });
      // Nothing was called yet: the last moment at which a signal can still take the run back on its own.
      const latest = await load(state.runId);
      if (!isLive(latest, running)) return latest;
      if (latest.heldRewind !== null)
        return failStage(latest, running, {
          kind: "action_error",
          reason: "A signal asked to go back before the action ran.",
          outcomeUnknown: false,
        });
      let performed: Awaited<ReturnType<typeof spec.perform>>;
      try {
        performed = await spec.perform(actionContext);
      } catch (error) {
        return failAction(error, true);
      }
      // The effect happened: it goes to the log whatever else was written meanwhile.
      current = await record(state, (fresh) => [
        {
          type: "action_executed",
          stage: spec.name,
          action: performed.action,
          result: performed.result,
          idempotencyKey,
          ...(stands(fresh) ? {} : { isLate: true }),
        },
      ]);
    }
    return record(current, (fresh) => {
      const result = fresh.actionResults[spec.name];
      return result && stands(fresh)
        ? [{ type: "stage_completed", stage: spec.name, output: result }]
        : [];
    });
  }

  async function openGate(
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "gate" }>,
  ): Promise<WorkflowState<Input> | null> {
    if (!spec.request) return commitBeforeEffect(state, [{ type: "gate_opened", gate: spec.name }]);
    let request: unknown;
    try {
      request = parseWith(spec.request.schema, await spec.request.build({ state }));
    } catch (error) {
      return commitBeforeEffect(state, [
        {
          type: "intervention_requested",
          stage: spec.name,
          reason: `Could not build the request of gate "${spec.name}": ${messageOf(error)}`,
          cause: "request_failed",
        },
      ]);
    }
    const recommendation = (request as { recommendation?: { verdict?: string; reason?: string } })
      .recommendation;
    if (spec.requireRecommendation && recommendation?.verdict !== "approve")
      return commitBeforeEffect(state, [
        {
          type: "gate_bypassed",
          gate: spec.name,
          request,
          reason: recommendation?.reason ?? "The request does not recommend approving.",
        },
      ]);
    return commitBeforeEffect(state, [{ type: "gate_opened", gate: spec.name, request }]);
  }

  function runStage(state: WorkflowState<Input>): Promise<WorkflowState<Input> | null> {
    const spec = workflow.stage(state.currentStage);
    switch (spec.kind) {
      case "gate":
        return openGate(state, spec);
      case "agent":
        return runAgent(state, spec);
      case "check":
        return runCheck(state, spec);
      case "action":
        return runAction(state, spec);
      case "terminal":
        return Promise.resolve(state);
    }
  }

  /** States returned by a step whose attempt was replaced: this executor stops driving. */
  const handedOver = new WeakSet<object>();
  /** The attempt each step opened, by the state the step loaded. */
  const opened = new WeakMap<object, Attempt>();

  async function stepUnlocked(runId: string): Promise<WorkflowState<Input>> {
    for (let attempt = 1; ; attempt++) {
      const state = await load(runId);
      if (state.status !== "running") return state;
      const next = await runStage(state);
      if (next) {
        const mine = opened.get(state);
        if (mine && wasReplaced(next, mine)) handedOver.add(next);
        return next;
      }
      if (attempt >= CONFLICT_ATTEMPTS) throw new ConcurrencyError(runId);
    }
  }

  async function advanceUnlocked(runId: string): Promise<WorkflowState<Input>> {
    for (let count = 0; count < MAX_STEPS; count++) {
      const state = await stepUnlocked(runId);
      if (state.status !== "running" || handedOver.has(state)) return state;
    }
    throw new InvariantError(
      `More than ${MAX_STEPS} steps without a pause: the workflow may loop. Check the gates' rework transitions.`,
    );
  }

  const continueUnlocked = (runId: string, state: WorkflowState<Input>) =>
    autoAdvance ? advanceUnlocked(runId) : Promise.resolve(state);

  /** Whether the log already holds this person's answer to this signal: a repeat of a call that stopped after writing it. */
  async function wasAnswered(
    runId: string,
    by: string,
    answer: NonNullable<ResumeInput["heldSignal"]>,
  ): Promise<boolean> {
    const events = await store.load(runId);
    const index = events.findIndex((event) => event.seq > answer.seq && event.type === "resumed");
    const resumed = events[index];
    return (
      resumed?.type === "resumed" &&
      resumed.by === by &&
      resumed.heldSignal === answer.choice &&
      reduceEvents(workflow, events.slice(0, index))?.heldRewind?.seq === answer.seq
    );
  }

  return {
    workflow,
    autoAdvance,

    async start({ runId, input, version }) {
      const parsed = workflow.parseInput(input);
      return withLock(runId, async () => {
        let state: WorkflowState<Input>;
        try {
          state = await commit(null, runId, [
            {
              type: "run_started",
              workflow: workflow.key,
              input: parsed,
              ...(version !== undefined ? { version } : {}),
            },
          ]);
        } catch (error) {
          if (error instanceof ConcurrencyError) throw new RunAlreadyExistsError(runId);
          throw error;
        }
        return continueUnlocked(runId, state);
      });
    },

    advance: (runId) => withLock(runId, () => advanceUnlocked(runId)),
    step: (runId) => withLock(runId, () => stepUnlocked(runId)),

    decide: (runId, gate, rawDecision, options = {}) =>
      withLock(runId, async () => {
        let { requestSeq } = options;
        for (let attempt = 1; ; attempt++) {
          let decision = rawDecision;
          const state = await load(runId);
          const spec = workflow.stage(state.currentStage);
          if (
            state.currentStage !== gate ||
            state.status !== "waiting_gate" ||
            spec.kind !== "gate" ||
            (requestSeq !== undefined && state.pendingGate?.seq !== requestSeq)
          )
            throw new GateNotOpenError(gate, state.currentStage);
          // A retry answers the same question, never a gate that was left and opened again.
          requestSeq ??= state.pendingGate?.seq;
          const transition = spec.decisions[decision.decision];
          if (!transition) throw new DecisionNotAllowedError(gate, decision.decision);
          if (spec.decision) {
            try {
              decision = spec.decision(decision, state.requests[gate]);
            } catch (error) {
              throw new DecisionInvalidError(messageOf(error));
            }
          }
          if (typeof decision.decidedBy !== "string" || decision.decidedBy.trim() === "")
            throw new DecisionInvalidError("Say who is deciding: decidedBy is required.");
          if ("goto" in transition && transition.feedback) {
            const text =
              transition.feedback === "comment" ? decision.comment : decision.instruction;
            if (typeof text !== "string" || text.trim() === "")
              throw new DecisionInvalidError(
                `The decision "${decision.decision}" needs its ${transition.feedback}: the run goes back to "${transition.goto}" with it.`,
              );
          }
          if (decision.decision === "edit") {
            if (decision.editedOutput === undefined)
              throw new DecisionInvalidError("An edit needs editedOutput: the replacement output.");
            const violations = (await spec.validate?.(decision.editedOutput, { state })) ?? [];
            if (violations.length > 0)
              throw new DecisionInvalidError(
                "The edited output breaks the gate's rules.",
                violations,
              );
          }
          const payloads: EventPayload[] = [{ type: "gate_decided", gate, decision }];
          if ("goto" in transition) {
            // The rework limit goes in the same write: no other writer can see the run going on past it.
            const decided = applyEvent(workflow, state, {
              type: "gate_decided",
              gate,
              decision,
              runId,
              seq: state.lastSeq + 1,
              at: now().toISOString(),
            });
            const limit = policyOf(decided).maxReworkRounds?.[gate];
            if (limit !== undefined && (decided.rounds[gate] ?? 0) > limit)
              payloads.push({
                type: "intervention_requested",
                stage: transition.goto,
                reason: `Gate "${gate}" sent the run back more than ${limit} time(s).`,
                cause: "rework_limit",
              });
          }
          let current: WorkflowState<Input>;
          try {
            current = await commit(state, runId, payloads);
          } catch (error) {
            if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
            continue;
          }
          return continueUnlocked(runId, current);
        }
      }),

    answer: (runId, raw, options = {}) =>
      withLock(runId, async () => {
        let { requestSeq } = options;
        for (let attempt = 1; ; attempt++) {
          const state = await load(runId);
          const pending = state.pendingDecision;
          const spec = pending ? workflow.stage(pending.stage) : undefined;
          const asking = requestSeq;
          if (asking !== undefined && pending?.seq !== asking) {
            const events = await store.load(runId);
            // A question opens at its request, and again at a version change while it waits.
            const opening = events.find((event) => event.seq === asking)?.type;
            const asked =
              opening === "decision_requested" || opening === "version_changed"
                ? events
                    .filter((event) => event.seq <= asking && event.type === "decision_requested")
                    .at(-1)
                : undefined;
            const answered = events.find(
              (event) =>
                event.type === "decision_answered" &&
                event.seq > asking &&
                event.stage === (asked as { stage?: string } | undefined)?.stage,
            );
            if (answered?.type === "decision_answered")
              throw new DecisionAlreadyAnsweredError(asking, answered.decision.decidedBy);
            throw new DecisionNotOpenError(state.status, asking);
          }
          if (state.status !== "waiting_decision" || !pending || spec?.kind !== "agent")
            throw new DecisionNotOpenError(state.status);
          // A retry answers the question first read, never the one that came after it.
          requestSeq ??= pending.seq;
          let decision: Decision;
          try {
            decision = spec.outcomes?.needsDecision?.decision(raw, pending.request) ?? raw;
          } catch (error) {
            throw new DecisionInvalidError(messageOf(error));
          }
          if (typeof decision.decidedBy !== "string" || decision.decidedBy.trim() === "")
            throw new DecisionInvalidError("Say who is deciding: decidedBy is required.");
          let answered: WorkflowState<Input>;
          try {
            answered = await commit(state, runId, [
              { type: "decision_answered", stage: pending.stage, decision },
            ]);
          } catch (error) {
            // Another writer got in between (the other answer, probably): look at the log again and classify.
            if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
            continue;
          }
          return continueUnlocked(runId, answered);
        }
      }),

    resume: (runId, input) =>
      withLock(runId, async () => {
        for (let attempt = 1; ; attempt++) {
          const state = await load(runId);
          const held = state.heldRewind;
          const answer = input.heldSignal;
          if (answer && state.status === "running" && (await wasAnswered(runId, input.by, answer)))
            return continueUnlocked(runId, state);
          if (
            answer !== undefined &&
            (state.status === "running" ||
              answer.seq !== held?.seq ||
              (answer.choice !== "apply" && answer.choice !== "dismiss"))
          )
            throw new HeldSignalError(
              runId,
              'that answer matches no signal waiting now. Read the run\'s state again and answer "apply" or "dismiss".',
            );
          if (state.status === "running") return continueUnlocked(runId, state);
          if (state.status !== "paused_budget" && state.status !== "needs_intervention")
            throw new NotResumableError(state.status);
          if (state.status === "paused_budget" && state.pause?.scope !== "ledger") {
            const raised = {
              ...state,
              budgetBonusUsdMicros: state.budgetBonusUsdMicros + (input.extraBudgetUsdMicros ?? 0),
            };
            if (
              workflow.stage(state.currentStage).kind === "agent" &&
              findBudgetBreach(raised, policyOf(state), state.currentStage)
            )
              throw new BudgetStillExceededError();
          }
          if (held !== null && answer === undefined)
            throw new HeldSignalError(
              runId,
              `a signal is waiting on "${state.currentStage}". Resume with heldSignal { choice, seq: state.heldRewind.seq }: "apply" if the action did not run (goes back to "${held.stage}"), "dismiss" to keep going.`,
            );
          let resumed: WorkflowState<Input>;
          try {
            resumed = await commit(state, runId, [
              {
                type: "resumed",
                by: input.by,
                ...(input.extraBudgetUsdMicros !== undefined
                  ? { extraBudgetUsdMicros: input.extraBudgetUsdMicros }
                  : {}),
                ...(answer ? { heldSignal: answer.choice } : {}),
              },
            ]);
          } catch (error) {
            if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
            continue;
          }
          return continueUnlocked(runId, resumed);
        }
      }),

    changeVersion: (runId, change) =>
      withLock(runId, async () => {
        if (typeof change.by !== "string" || change.by.trim() === "")
          throw new InvariantError("Say who is changing the version: `by` is required.");
        const state = await load(runId);
        if (state.status === "running" || state.status === "done" || state.status === "discarded")
          throw new VersionChangeNotAllowedError(state.status);
        // The merged input must still be a valid input of the workflow.
        workflow.parseInput({ ...(state.input as object), ...change.inputPatch });
        return commit(state, runId, [
          {
            type: "version_changed",
            from: state.version,
            to: change.version,
            by: change.by,
            ...(change.inputPatch ? { inputPatch: change.inputPatch } : {}),
          },
        ]);
      }),

    assign: (runId, input) =>
      withLock(runId, async () => {
        const isName = (value: unknown) => typeof value === "string" && value.trim() !== "";
        if (!isName(input.by))
          throw new InvariantError("`by` is required: say who changes the owner.");
        if (input.to !== null && !isName(input.to))
          throw new InvariantError("`to` is a name, or null to release the run.");
        for (let attempt = 1; ; attempt++) {
          const state = await load(runId);
          if (input.expectedOwner !== undefined && input.expectedOwner !== state.owner)
            throw new OwnerConflictError(state.owner);
          if (input.to === state.owner) return state;
          try {
            return await commit(state, runId, [
              { type: "owner_changed", from: state.owner, to: input.to, by: input.by },
            ]);
          } catch (error) {
            // Another writer got in between: read the owner again and check the expectation again.
            if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
          }
        }
      }),

    async signal(runId, signal) {
      const spec = workflow.signals[signal.name];
      if (!spec) throw new UnknownSignalError(signal.name, Object.keys(workflow.signals));
      let payload: unknown;
      try {
        payload = parseWith(spec.payload, signal.payload);
      } catch (error) {
        throw new SignalInvalidError(signal.name, messageOf(error));
      }
      return withLock(runId, async () => {
        for (let attempt = 1; ; attempt++) {
          const state = await load(runId);
          if (
            state.signalKeys[`${signal.name}:${signal.key}`] !== undefined ||
            isHeldCopy(workflow, state, { ...signal, payload }, now().toISOString())
          )
            return { state, duplicate: true };
          let recorded: WorkflowState<Input>;
          try {
            recorded = await commit(state, runId, [
              { type: "signal_received", name: signal.name, key: signal.key, payload },
            ]);
          } catch (error) {
            // Another writer got in between (a repeated delivery, or a step): look again.
            if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
            continue;
          }
          // A held signal means an attempt is under way or a person is due: driving the run from here would get in between.
          if (recorded.heldRewind !== null) return { state: recorded, duplicate: false };
          return { state: await continueUnlocked(runId, recorded), duplicate: false };
        }
      });
    },

    executeAction: (runId, stage) =>
      withLock(runId, async () => {
        for (let attempt = 1; ; attempt++) {
          const state = await load(runId);
          const spec = workflow.stage(stage);
          if (spec.kind !== "action")
            throw new InvariantError(`Stage "${stage}" is not an action.`);
          const next = await runAction(state, spec);
          if (next) return next;
          if (attempt >= CONFLICT_ATTEMPTS) throw new ConcurrencyError(runId);
        }
      }),

    async getView(runId) {
      const events = await store.load(runId);
      const state = reduceEvents(workflow, events);
      if (!state) throw new RunNotFoundError(runId);
      return { state, events };
    },

    async listRuns() {
      const ids = await store.listRunIds();
      const states = await Promise.all(ids.map(load));
      return states.sort((a, b) => a.runId.localeCompare(b.runId));
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
