import {
  defaultPricing,
  estimateLoopCostMicros,
  extractJsonObject,
  runToolLoop,
  type CompletionRequest,
  type LoopCall,
} from "@tropicalhub/kit-ai";
import {
  ApprovalRequiredError,
  BudgetStillExceededError,
  ConcurrencyError,
  DecisionAlreadyAnsweredError,
  DecisionInvalidError,
  DecisionNotAllowedError,
  DecisionNotOpenError,
  GateNotOpenError,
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
import { reduceEvents } from "./reducer.ts";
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
  /** Deduplication key: the same `name` and `key` is applied once, however many times it is delivered. */
  key: string;
  payload: unknown;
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
  /** A human decision at the open gate. Validated, appended, then the run continues. */
  decide(runId: string, gate: string, decision: Decision): Promise<WorkflowState<Input>>;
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
  /** Continues a paused, stuck or interrupted run. State comes only from the log. */
  resume(
    runId: string,
    input: { by: string; extraBudgetUsdMicros?: number },
  ): Promise<WorkflowState<Input>>;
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
  /** Records an outside event. The same `name` and `key` twice changes nothing (`duplicate: true`). */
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
const SIGNAL_ATTEMPTS = 3;
const OWNER_ATTEMPTS = 3;
const ANSWER_ATTEMPTS = 3;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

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

  function failStage(
    state: WorkflowState<Input>,
    failure: {
      stage: string;
      attempt: number;
      kind: FailureKind;
      reason: string;
      violations?: Violation[];
      forceIntervention?: boolean;
      cause?: InterventionCause;
    },
  ): Promise<WorkflowState<Input>> {
    const payloads: EventPayload[] = [
      {
        type: "stage_failed",
        stage: failure.stage,
        attempt: failure.attempt,
        kind: failure.kind,
        reason: failure.reason,
        violations: failure.violations ?? [],
      },
    ];
    if (failure.attempt >= policyOf(state).maxStageAttempts || failure.forceIntervention)
      payloads.push({
        type: "intervention_requested",
        stage: failure.stage,
        reason: `Stage "${failure.stage}" failed: ${failure.reason}`,
        cause:
          failure.cause ?? (failure.forceIntervention ? "precheck_failed" : "retries_exhausted"),
      });
    return commit(state, state.runId, payloads);
  }

  function begin(
    state: WorkflowState<Input>,
    stage: string,
  ): Promise<{ state: WorkflowState<Input>; attempt: number }> {
    const attempt = (state.attempts[stage] ?? 0) + 1;
    return commit(state, state.runId, [
      {
        type: "stage_started",
        stage,
        attempt,
        ...(state.version !== undefined ? { version: state.version } : {}),
      },
    ]).then((started) => ({ state: started, attempt }));
  }

  async function ensureLedger(): Promise<void> {
    if (!deps.ledger || !workflow.ledger) return;
    ledgerReady ??= deps.ledger.ensure(workflow.key, workflow.ledger);
    await ledgerReady;
  }

  async function runAgent(
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "agent" }>,
  ): Promise<WorkflowState<Input>> {
    const stage = spec.name;
    const breach = findBudgetBreach(state, policyOf(state), stage);
    if (breach) return commit(state, state.runId, [{ type: "budget_exceeded", stage, ...breach }]);

    const started = await begin(state, stage);
    let current = started.state;
    const { attempt } = started;
    const stageContext = context(current, stage, attempt);

    let input: unknown;
    try {
      input = parseWith(spec.input.schema, await spec.input.build(stageContext));
    } catch (error) {
      return failStage(current, {
        stage,
        attempt,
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
          return failStage(current, {
            stage,
            attempt,
            kind: "model_error",
            reason:
              "A call with this reference was already reserved in the cost ledger and may have been charged. Check the ledger, then resume.",
            forceIntervention: true,
            cause: "duplicate_call",
          });
        return commit(current, state.runId, [
          {
            type: "budget_exceeded",
            stage,
            scope: "ledger",
            limitUsdMicros: 0,
            spentUsdMicros: current.cost.totalUsdMicros,
            reason: `The cost ledger refused the call (${reserved.reason}).`,
          },
        ]);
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
    if (usageId !== undefined)
      await deps.ledger?.settle(usageId, {
        outcome: result.ok ? "ok" : "failed",
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        costUsdMicros: result.costMicros,
      });
    if (calls.length > 0)
      current = await commit(
        current,
        state.runId,
        calls.map((call) => ({
          type: "model_called" as const,
          stage,
          attempt,
          model: call.model,
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          costUsdMicros: call.costMicros,
          ...(call.isEstimated ? { isEstimated: true } : {}),
        })),
      );
    if (!result.ok)
      return failStage(current, {
        stage,
        attempt,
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
          return commit(current, state.runId, [
            {
              type: "intervention_requested",
              stage,
              reason: outcome.blocked.question,
              cause: "blocked_external",
              blocked: outcome.blocked,
            },
          ]);
        if (outcome.kind === "needs_decision") {
          const asks = spec.outcomes.needsDecision as NonNullable<
            NonNullable<typeof spec.outcomes>["needsDecision"]
          >;
          const verdict = (
            outcome.request as { recommendation?: { verdict?: string; reason?: string } }
          ).recommendation;
          if (asks.requireRecommendation && verdict?.verdict !== "approve")
            return failStage(current, {
              stage,
              attempt,
              kind: "check_failed",
              reason: "The stage asked for a decision it does not recommend.",
              violations: [
                {
                  rule: "not_recommended",
                  detail: `Do not ask a person to approve what you do not recommend (${verdict?.reason ?? "no recommendation given"}). Take another path or say you are blocked.`,
                },
              ],
            });
          return commit(current, state.runId, [
            { type: "decision_requested", stage, attempt, request: outcome.request },
          ]);
        }
        output = outcome.output;
      } else output = parseWith(spec.output.schema, parsed);
    } catch (error) {
      return failStage(current, {
        stage,
        attempt,
        kind: "invalid_output",
        reason: messageOf(error),
      });
    }

    const checkContext = context(current, stage, attempt);
    let violations: Violation[];
    try {
      violations = (await spec.checks?.(output, checkContext)) ?? [];
    } catch (error) {
      return failStage(current, { stage, attempt, kind: "action_error", reason: messageOf(error) });
    }
    if (violations.length > 0)
      return failStage(current, {
        stage,
        attempt,
        kind: "check_failed",
        reason: `The output failed the checks: ${violations.map((entry) => entry.rule).join(", ")}.`,
        violations,
      });

    // Asked before `enrich`: it reads the output the model gave, and when it fails there is no side effect to lose.
    let skippedTo: string | undefined;
    if (spec.skip)
      try {
        const jumps: unknown = spec.skip.when(output, current);
        if (typeof jumps !== "boolean") throw new Error("it must return a boolean");
        if (jumps) skippedTo = spec.skip.to;
      } catch (error) {
        // Another attempt would pay for the model again and fail the same way: a person looks.
        return failStage(current, {
          stage,
          attempt,
          kind: "action_error",
          reason: `skip.when failed: ${messageOf(error)}`,
          forceIntervention: true,
        });
      }

    const payloads: EventPayload[] = [];
    if (spec.enrich) {
      try {
        const enriched = await spec.enrich(output, checkContext);
        output = enriched.output;
        if (enriched.action) payloads.push({ type: "action_executed", stage, ...enriched.action });
      } catch (error) {
        return failStage(current, {
          stage,
          attempt,
          kind: "action_error",
          reason: messageOf(error),
        });
      }
    }
    payloads.push({
      type: "stage_completed",
      stage,
      output,
      ...(skippedTo !== undefined ? { skippedTo } : {}),
    });
    return commit(current, state.runId, payloads);
  }

  async function runCheck(
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "check" }>,
  ): Promise<WorkflowState<Input>> {
    const { state: current, attempt } = await begin(state, spec.name);
    let violations: Violation[];
    try {
      violations = await spec.check(context(current, spec.name, attempt));
    } catch (error) {
      return failStage(current, {
        stage: spec.name,
        attempt,
        kind: "action_error",
        reason: messageOf(error),
      });
    }
    if (violations.length > 0)
      return failStage(current, {
        stage: spec.name,
        attempt,
        kind: "check_failed",
        reason: `The check failed: ${violations.map((entry) => entry.rule).join(", ")}.`,
        violations,
      });
    return commit(current, state.runId, [
      { type: "stage_completed", stage: spec.name, output: { passed: true } },
    ]);
  }

  async function runAction(
    initial: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "action" }>,
  ): Promise<WorkflowState<Input>> {
    // Second layer: the approval is read from the log state, not trusted from the caller.
    if (!initial.approvals[spec.requires])
      throw new ApprovalRequiredError(spec.name, spec.requires);
    if (initial.currentStage !== spec.name || initial.status !== "running")
      throw new InvariantError(
        `Stage "${spec.name}" cannot run now (current stage: "${initial.currentStage}", status: ${initial.status}).`,
      );
    const { state, attempt } = await begin(initial, spec.name);
    const stageContext = context(state, spec.name, attempt);

    let violations: Violation[];
    try {
      violations = (await spec.precheck?.(stageContext)) ?? [];
    } catch (error) {
      return failStage(state, {
        stage: spec.name,
        attempt,
        kind: "action_error",
        reason: messageOf(error),
      });
    }
    if (violations.length > 0)
      return failStage(state, {
        stage: spec.name,
        attempt,
        kind: "check_failed",
        reason: `The action cannot run: ${violations.map((entry) => entry.detail).join(" ")}`,
        violations,
        forceIntervention: true,
      });

    let current = state;
    let result = state.actionResults[spec.name];
    try {
      if (!result) {
        // The external write happens once; its result is logged before the stage completes, so a restart reuses it.
        const performed = await spec.perform(stageContext);
        result = performed.result;
        current = await commit(current, state.runId, [
          { type: "action_executed", stage: spec.name, action: performed.action, result },
        ]);
      }
    } catch (error) {
      return failStage(state, {
        stage: spec.name,
        attempt,
        kind: "action_error",
        reason: messageOf(error),
      });
    }
    return commit(current, state.runId, [
      { type: "stage_completed", stage: spec.name, output: result },
    ]);
  }

  async function openGate(
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "gate" }>,
  ): Promise<WorkflowState<Input>> {
    if (!spec.request)
      return commit(state, state.runId, [{ type: "gate_opened", gate: spec.name }]);
    let request: unknown;
    try {
      request = parseWith(spec.request.schema, await spec.request.build({ state }));
    } catch (error) {
      return commit(state, state.runId, [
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
      return commit(state, state.runId, [
        {
          type: "gate_bypassed",
          gate: spec.name,
          request,
          reason: recommendation?.reason ?? "The request does not recommend approving.",
        },
      ]);
    return commit(state, state.runId, [{ type: "gate_opened", gate: spec.name, request }]);
  }

  async function stepUnlocked(runId: string): Promise<WorkflowState<Input>> {
    const state = await load(runId);
    if (state.status !== "running") return state;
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
        return state;
    }
  }

  async function advanceUnlocked(runId: string): Promise<WorkflowState<Input>> {
    for (let count = 0; count < MAX_STEPS; count++) {
      const state = await stepUnlocked(runId);
      if (state.status !== "running") return state;
    }
    throw new InvariantError(
      `More than ${MAX_STEPS} steps without a pause: the workflow may loop. Check the gates' rework transitions.`,
    );
  }

  const continueUnlocked = (runId: string, state: WorkflowState<Input>) =>
    autoAdvance ? advanceUnlocked(runId) : Promise.resolve(state);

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

    decide: (runId, gate, rawDecision) =>
      withLock(runId, async () => {
        let decision = rawDecision;
        const state = await load(runId);
        const spec = workflow.stage(state.currentStage);
        if (state.currentStage !== gate || state.status !== "waiting_gate" || spec.kind !== "gate")
          throw new GateNotOpenError(gate, state.currentStage);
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
          const text = transition.feedback === "comment" ? decision.comment : decision.instruction;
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
        let current = await commit(state, runId, [{ type: "gate_decided", gate, decision }]);
        const limit = policyOf(current).maxReworkRounds?.[gate];
        if ("goto" in transition && limit !== undefined && (current.rounds[gate] ?? 0) > limit)
          current = await commit(current, runId, [
            {
              type: "intervention_requested",
              stage: transition.goto,
              reason: `Gate "${gate}" sent the run back more than ${limit} time(s).`,
              cause: "rework_limit",
            },
          ]);
        return continueUnlocked(runId, current);
      }),

    answer: (runId, raw, options = {}) =>
      withLock(runId, async () => {
        for (let attempt = 1; ; attempt++) {
          const state = await load(runId);
          const pending = state.pendingDecision;
          const spec = pending ? workflow.stage(pending.stage) : undefined;
          const { requestSeq } = options;
          if (requestSeq !== undefined && pending?.seq !== requestSeq) {
            const events = await store.load(runId);
            const asked = events.find(
              (event) => event.seq === requestSeq && event.type === "decision_requested",
            );
            const answered = events.find(
              (event) =>
                event.type === "decision_answered" &&
                event.seq > requestSeq &&
                event.stage === (asked as { stage?: string } | undefined)?.stage,
            );
            if (answered?.type === "decision_answered")
              throw new DecisionAlreadyAnsweredError(requestSeq, answered.decision.decidedBy);
            throw new DecisionNotOpenError(state.status, requestSeq);
          }
          if (state.status !== "waiting_decision" || !pending || spec?.kind !== "agent")
            throw new DecisionNotOpenError(state.status);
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
            if (!(error instanceof ConcurrencyError) || attempt >= ANSWER_ATTEMPTS) throw error;
            continue;
          }
          return continueUnlocked(runId, answered);
        }
      }),

    resume: (runId, input) =>
      withLock(runId, async () => {
        const state = await load(runId);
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
        const resumed = await commit(state, runId, [
          {
            type: "resumed",
            by: input.by,
            ...(input.extraBudgetUsdMicros !== undefined
              ? { extraBudgetUsdMicros: input.extraBudgetUsdMicros }
              : {}),
          },
        ]);
        return continueUnlocked(runId, resumed);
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
            if (!(error instanceof ConcurrencyError) || attempt >= OWNER_ATTEMPTS) throw error;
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
          if (state.signalKeys[`${signal.name}:${signal.key}`] !== undefined)
            return { state, duplicate: true };
          try {
            const recorded = await commit(state, runId, [
              { type: "signal_received", name: signal.name, key: signal.key, payload },
            ]);
            return { state: await continueUnlocked(runId, recorded), duplicate: false };
          } catch (error) {
            // Another writer got in between (a repeated delivery, or a step): look again.
            if (!(error instanceof ConcurrencyError) || attempt >= SIGNAL_ATTEMPTS) throw error;
          }
        }
      });
    },

    executeAction: (runId, stage) =>
      withLock(runId, async () => {
        const state = await load(runId);
        const spec = workflow.stage(stage);
        if (spec.kind !== "action") throw new InvariantError(`Stage "${stage}" is not an action.`);
        return runAction(state, spec);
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
