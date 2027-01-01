import type { ToolContext } from "@tropicalhub/kit-tools";
import {
  AiProviderError,
  defaultPricing,
  pricingFor,
  UnknownPriceError,
  estimateLoopCostMicros,
  extractJsonObject,
  runToolLoop,
  type AiProvider,
  type CompletionRequest,
  type LoopCall,
  type LoopExchange,
  type LoopToolRun,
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
import { createTranscriptRecorder, exchangeEntries } from "./transcript.ts";
import {
  DONE,
  parseWith,
  type EngineDeps,
  type BlockedExternal,
  type Decision,
  type EventPayload,
  type FailureKind,
  type GateTransition,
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
}

/** An executor driving a run, known by the drive epoch (`state.driveSeq`) of its own last write. */
interface Driver {
  runId: string;
  epoch: number;
}

/** The completion of an action whose effect is on record, whatever it returned (`null` and nothing included); else no event. */
const completionOf = (state: WorkflowState<any>, stage: string): EventPayload[] =>
  Object.hasOwn(state.actionResults, stage)
    ? [{ type: "stage_completed", stage, output: state.actionResults[stage] }]
    : [];

/** False once the log handed the run to somebody else: this executor then writes only what already happened, and stops. */
const drives = (state: WorkflowState<any>, driver: Driver): boolean =>
  state.driveSeq === driver.epoch;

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
    isGuarded: true,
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
  // The provider's own prices when it has them (a catalog's, a router's); a covered one is never refused for a price.
  const pricing = deps.provider
    ? pricingFor(deps.provider, deps.pricing)
    : (deps.pricing ?? defaultPricing);
  const autoAdvance = deps.autoAdvance ?? true;
  const transcripts = deps.transcript ? createTranscriptRecorder(deps.transcript) : undefined;
  const hasAgent = workflow.stages.some((stage) => stage.kind === "agent");
  if (hasAgent && !deps.provider)
    throw new WorkflowDeclarationError(
      `createWorkflowEngine("${workflow.key}"): agent stages need a kit-ai provider (createFakeProvider() in tests).`,
    );
  if (deps.ledger && !workflow.ledger)
    throw new WorkflowDeclarationError(
      `createWorkflowEngine("${workflow.key}"): add ledger: { enabled, monthlyCeilingUsdMicros } to defineWorkflow.`,
    );

  const listeners = new Set<(event: WorkflowEvent) => void>();
  const locks = new Map<string, Promise<unknown>>();
  let ledgerReady: Promise<void> | undefined;

  const policyOf = (state: WorkflowState<Input>): WorkflowPolicy => ({
    ...workflow.policy,
    ...deps.policy?.(state),
  });

  /**
   * The write of a gate sending the run back, by a person or on its own. Past the rework limit it also hands the run to a
   * person, in the same write: no other writer can see the run going on past the limit. `fallback` bounds the send-backs nobody
   * decides when the gate declares no limit: they would repeat, paying for each, with no one looking.
   */
  const sendBack = (
    state: WorkflowState<Input>,
    payload: EventPayload,
    gate: string,
    transition: GateTransition,
    fallback?: number,
  ): EventPayload[] => {
    const limit = policyOf(state).maxReworkRounds?.[gate] ?? fallback;
    if (!("goto" in transition) || limit === undefined || (state.rounds[gate] ?? 0) < limit)
      return [payload];
    return [
      payload,
      {
        type: "intervention_requested",
        stage: transition.goto,
        reason: `Gate "${gate}" sent the run back more than ${limit} time(s).`,
        cause: "rework_limit",
      },
    ];
  };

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

  /**
   * Appends before anything happened in the world, on the state the executor drives from: null means the log moved, so the step
   * must be looked at again.
   */
  async function commitBeforeEffect(
    driver: Driver,
    state: WorkflowState<Input>,
    payloads: EventPayload[],
  ): Promise<WorkflowState<Input> | null> {
    try {
      const written = await commit(state, state.runId, payloads);
      driver.epoch = written.driveSeq;
      return written;
    } catch (error) {
      if (error instanceof ConcurrencyError) return null;
      throw error;
    }
  }

  /**
   * The one guard of a write that follows an await (a model call, an external effect). Another writer never makes it lost: on a
   * conflict the log is read again and `next` says what still holds. `isDriving` is false once somebody else drives the run:
   * then only facts (money spent, an effect done) belong in the log, marked late.
   */
  async function record(
    driver: Driver,
    state: WorkflowState<Input>,
    next: (fresh: WorkflowState<Input>, isDriving: boolean) => EventPayload[],
  ): Promise<WorkflowState<Input>> {
    let fresh = state;
    for (let attempt = 1; ; attempt++) {
      const isDriving = drives(fresh, driver);
      const payloads = next(fresh, isDriving);
      if (payloads.length === 0) return fresh;
      try {
        const written = await commit(fresh, fresh.runId, payloads);
        if (isDriving) driver.epoch = written.driveSeq;
        return written;
      } catch (error) {
        if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
        fresh = await load(fresh.runId);
      }
    }
  }

  function failStage(
    driver: Driver,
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
    facts: EventPayload[] = [],
  ): Promise<WorkflowState<Input>> {
    return record(driver, state, (fresh, isDriving) => {
      if (!isDriving) return facts;
      // An effect the log proves happened (the late call of a superseded executor) cannot fail: the stage completes with it.
      const completion = completionOf(fresh, running.stage);
      if (completion[0]) return completion;
      const payloads: EventPayload[] = [
        ...facts,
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
    driver: Driver,
    state: WorkflowState<Input>,
    stage: string,
  ): Promise<{ state: WorkflowState<Input>; running: Attempt } | null> {
    const attempt = (state.attempts[stage] ?? 0) + 1;
    const started = await commitBeforeEffect(driver, state, [
      {
        type: "stage_started",
        stage,
        attempt,
        ...(state.version !== undefined ? { version: state.version } : {}),
      },
    ]);
    return started && { state: started, running: { stage, attempt } };
  }

  async function ensureLedger(): Promise<void> {
    if (!deps.ledger || !workflow.ledger) return;
    // A failure is not kept: the next stage asks again, or one moment without the database would fail them all until a restart.
    ledgerReady ??= deps.ledger.ensure(workflow.key, workflow.ledger).catch((error: unknown) => {
      ledgerReady = undefined;
      throw error;
    });
    await ledgerReady;
  }

  /**
   * One method of the provider, a tool or a stage as a driver may use it: the log is read right before each call. Everything else is
   * read from the target itself, so one built from a class keeps its members.
   */
  const fenced = <T extends object>(driver: Driver, target: T, method: keyof T): T =>
    Object.create(target, {
      [method]: {
        value: async (first: never, second: never) => {
          if (!drives(await load(driver.runId), driver))
            throw new AiProviderError("unavailable", "Superseded.");
          // TypeScript emits `target[method](...)`: `this` stays the target.
          return (target[method] as (a: never, b: never) => unknown)(first, second);
        },
      },
    });

  async function runAgent(
    driver: Driver,
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "agent" }>,
  ): Promise<WorkflowState<Input> | null> {
    const stage = spec.name;
    const breach = findBudgetBreach(state, policyOf(state), stage);
    if (breach)
      return commitBeforeEffect(driver, state, [{ type: "budget_exceeded", stage, ...breach }]);

    const started = await begin(driver, state, stage);
    if (!started) return null;
    let current = started.state;
    const { running } = started;
    const { attempt } = running;
    const stageContext = context(current, stage, attempt);

    let input: unknown;
    let toolContext: ToolContext;
    try {
      input = parseWith(spec.input.schema, await spec.input.build(stageContext));
      // Here and not at the call: past this point the ledger holds a reservation that a throw would leave open.
      toolContext = spec.toolContext?.(stageContext) ?? { principal: null };
    } catch (error) {
      return failStage(driver, current, running, {
        kind: "input_error",
        reason: `Could not build the stage input: ${messageOf(error)}`,
      });
    }

    const provider = fenced(driver, deps.provider as AiProvider, "complete");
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
      // Everything that is sent is paid for: the texts, the answer's schema and the tools.
      const characters =
        spec.system.length +
        userText.length +
        JSON.stringify(request.schema).length +
        (request.tools ? JSON.stringify(request.tools).length : 0);
      try {
        await pricing.load?.(model);
        budgetMicros = estimateLoopCostMicros(
          model,
          characters,
          maxOutputTokens,
          maxSteps,
          pricing,
        );
      } catch (error) {
        if (!(error instanceof UnknownPriceError)) throw error;
        // Nothing was reserved or sent: a ceiling cannot hold what has no price.
        return failStage(driver, current, running, {
          kind: "model_error",
          reason: error.message,
          forceIntervention: true,
        });
      }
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
          return failStage(driver, current, running, {
            kind: "model_error",
            reason:
              "A call with this reference was already reserved: it may have been charged. Check the ledger, then resume.",
            forceIntervention: true,
            cause: "duplicate_call",
          });
        return record(driver, current, (fresh, isDriving) =>
          isDriving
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
    const exchanges: LoopExchange[] = [];
    const toolRuns: LoopToolRun[] = [];
    const result = await runToolLoop({
      provider,
      request,
      tools: tools.map((tool) => fenced(driver, tool, "execute")),
      toolContext,
      maxSteps,
      budgetMicros,
      pricing,
      onCall: (call) => calls.push(call),
      ...(transcripts
        ? {
            // The loop's request keeps growing: what is kept is copied now.
            // A copy that cannot be made loses that line of the record, never the run (or a tool call run twice).
            onExchange: (exchange: LoopExchange) => {
              try {
                exchanges.push({ ...exchange, request: structuredClone(exchange.request) });
              } catch (error) {
                transcripts.report(error, state.runId);
              }
            },
            onToolRun: (run: LoopToolRun) => {
              try {
                toolRuns.push(structuredClone(run));
              } catch (error) {
                transcripts.report(error, state.runId);
              }
            },
          }
        : {}),
    });
    // What was asked and answered is kept even when the run has moved on meanwhile: the call happened.
    if (transcripts)
      await transcripts.write(
        state.runId,
        state.input,
        exchangeEntries(
          { stage, stageSeq: current.stageStartSeq, attempt },
          transcripts.extrasOf(current, stage),
          exchanges,
          calls,
          toolRuns,
        ),
      );
    try {
      // The money is spent: these reach the log even if the run has moved on meanwhile.
      current = await record(driver, current, (_fresh, isDriving) =>
        calls.map((call) => ({
          type: "model_called" as const,
          stage,
          attempt,
          model: call.model,
          inputTokens: call.inputTokens,
          outputTokens: call.outputTokens,
          costUsdMicros: call.costMicros,
          ...(call.isEstimated ? { isEstimated: true } : {}),
          ...(isDriving ? {} : { isLate: true }),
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
    if (!drives(current, driver)) return current;
    if (!result.ok)
      return failStage(driver, current, running, {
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
          return record(driver, current, (_fresh, isDriving) =>
            isDriving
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
            return failStage(driver, current, running, {
              kind: "check_failed",
              reason: "The stage asked for a decision it does not recommend.",
              violations: [
                {
                  rule: "not_recommended",
                  detail: `Do not ask approval for what you do not recommend (${verdict?.reason ?? "no recommendation given"}). Take another path or say you are blocked.`,
                },
              ],
            });
          return record(driver, current, (_fresh, isDriving) =>
            isDriving
              ? [{ type: "decision_requested", stage, attempt, request: outcome.request }]
              : [],
          );
        }
        output = outcome.output;
      } else output = parseWith(spec.output.schema, parsed);
    } catch (error) {
      const reason = messageOf(error);
      return failStage(driver, current, running, { kind: "invalid_output", reason });
    }

    const checkContext = context(current, stage, attempt);
    let violations: Violation[];
    try {
      violations = (await spec.checks?.(output, checkContext)) ?? [];
    } catch (error) {
      return failStage(driver, current, running, {
        kind: "action_error",
        reason: messageOf(error),
      });
    }
    if (violations.length > 0)
      return failStage(driver, current, running, {
        kind: "check_failed",
        reason: `The output failed the checks: ${violations.map((entry) => entry.rule).join(", ")}.`,
        violations,
      });

    let skippedTo: string | undefined;
    let effect: Extract<EventPayload, { type: "action_executed" }> | undefined;
    // What `enrich` did when the stage does not complete by it: on record, standing for nothing.
    const lateEffects = (): EventPayload[] => (effect ? [{ ...effect, isLate: true }] : []);
    /** Asks a declared predicate. A promise back means it gave no answer and the stage failed. */
    const askSkip = (key: "when" | "whenEnriched") => {
      const predicate = spec.skip?.[key] as
        | ((value: unknown, state: typeof current) => unknown)
        | undefined;
      if (!predicate) return;
      try {
        const jumps = predicate(output, current);
        if (typeof jumps !== "boolean") throw new Error("it must return a boolean");
        if (jumps) skippedTo = spec.skip?.to;
      } catch (error) {
        // Another attempt would pay for the model again and fail the same way: a person looks.
        // Resuming runs `enrich` again: whoever resumes must know first that its action is already out there.
        const ran = effect ? `, "${effect.action}" ran` : "";
        return failStage(
          driver,
          current,
          running,
          {
            kind: "action_error",
            reason: `skip.${key} failed${ran}: ${messageOf(error)}`,
            forceIntervention: true,
            cause: effect ? "not_retryable" : "precheck_failed",
          },
          lateEffects(),
        );
      }
    };
    // `when` is asked before `enrich`, with no side effect to lose; `whenEnriched` after it, keeping what `enrich` did.
    const refused = askSkip("when");
    if (refused) return refused;
    if (spec.enrich) {
      try {
        // The checks may have taken long: the side step is fenced like the model and the tools.
        const enriched = await fenced(driver, spec, "enrich").enrich!(output, checkContext);
        output = enriched.output;
        if (enriched.action) effect = { type: "action_executed", stage, ...enriched.action };
      } catch (error) {
        return failStage(driver, current, running, {
          kind: "action_error",
          reason: messageOf(error),
        });
      }
    }
    const refusedEnriched = askSkip("whenEnriched");
    if (refusedEnriched) return refusedEnriched;
    return record(driver, current, (_fresh, isDriving) => {
      if (!isDriving) return lateEffects();
      return [
        ...(effect ? [effect] : []),
        {
          type: "stage_completed",
          stage,
          output,
          ...(skippedTo !== undefined ? { skippedTo } : {}),
        },
      ];
    });
  }

  async function runCheck(
    driver: Driver,
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "check" }>,
  ): Promise<WorkflowState<Input> | null> {
    const started = await begin(driver, state, spec.name);
    if (!started) return null;
    const { state: current, running } = started;
    let violations: Violation[];
    try {
      violations = await spec.check(context(current, spec.name, running.attempt));
    } catch (error) {
      return failStage(driver, current, running, {
        kind: "action_error",
        reason: messageOf(error),
      });
    }
    if (violations.length > 0)
      return failStage(driver, current, running, {
        kind: "check_failed",
        reason: `The check failed: ${violations.map((entry) => entry.rule).join(", ")}.`,
        violations,
      });
    return record(driver, current, (_fresh, isDriving) =>
      isDriving ? [{ type: "stage_completed", stage: spec.name, output: { passed: true } }] : [],
    );
  }

  async function runAction(
    driver: Driver,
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
    const blocked = Object.hasOwn(initial.actionResults, spec.name)
      ? undefined
      : initial.heldRewind !== null
        ? "signal_held"
        : spec.autoRetry === false && initial.actionInFlight?.unresolved
          ? "not_retryable"
          : undefined;
    if (blocked)
      return commitBeforeEffect(driver, initial, [
        {
          type: "intervention_requested",
          stage: spec.name,
          reason: `"${spec.name}" may have run. Check the external system, then resume: it reuses the idempotency key.`,
          cause: blocked,
        },
      ]);
    const started = await begin(driver, initial, spec.name);
    if (!started) return null;
    const { state, running } = started;

    const failAction = (error: unknown, called: boolean) => {
      const notRetryable = error instanceof ActionNotRetryableError;
      const forbidsRepeat = notRetryable || (called && spec.autoRetry === false);
      // A call that threw may still have reached the other side, unless it says nothing did.
      const mayHaveRun = notRetryable || (called && !(error instanceof ActionNotPerformedError));
      return failStage(driver, state, running, {
        kind: "action_error",
        reason: messageOf(error),
        outcomeUnknown: mayHaveRun,
        ...(forbidsRepeat ? { forceIntervention: true, cause: "not_retryable" as const } : {}),
      });
    };

    let current = state;
    // A logged result is the proof the effect happened: it is neither prechecked nor performed again.
    if (!Object.hasOwn(current.actionResults, spec.name)) {
      const idempotencyKey = actionIdempotencyKey(state, spec.name, spec.requires) as string;
      const actionContext = { ...context(state, spec.name, running.attempt), idempotencyKey };
      let violations: Violation[];
      try {
        violations = (await spec.precheck?.(actionContext)) ?? [];
      } catch (error) {
        return failAction(error, false);
      }
      if (violations.length > 0)
        return failStage(driver, state, running, {
          kind: "check_failed",
          reason: `The action cannot run: ${violations.map((entry) => entry.detail).join(" ")}`,
          violations,
          forceIntervention: true,
          outcomeUnknown: false,
        });
      // The last moment before the call: the drive may have passed on, a signal may still take the run back on its own, and the
      // late call of a superseded executor may have logged its result meanwhile.
      current = await load(state.runId);
      if (!drives(current, driver)) return current;
      if (!Object.hasOwn(current.actionResults, spec.name)) {
        if (current.heldRewind !== null)
          return failStage(driver, current, running, {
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
        current = await record(driver, current, (_fresh, isDriving) => [
          {
            type: "action_executed",
            stage: spec.name,
            action: performed.action,
            result: performed.result,
            idempotencyKey,
            ...(isDriving ? {} : { isLate: true }),
          },
        ]);
      }
    }
    return record(driver, current, (fresh, isDriving) =>
      isDriving ? completionOf(fresh, spec.name) : [],
    );
  }

  async function openGate(
    driver: Driver,
    state: WorkflowState<Input>,
    spec: Extract<StageDeclaration, { kind: "gate" }>,
  ): Promise<WorkflowState<Input> | null> {
    const write = (payload: EventPayload) => commitBeforeEffect(driver, state, [payload]);
    if (!spec.request) return write({ type: "gate_opened", gate: spec.name });
    let request: unknown;
    try {
      request = parseWith(spec.request.schema, await spec.request.build({ state }));
    } catch (error) {
      return write({
        type: "intervention_requested",
        stage: spec.name,
        reason: `Could not build the request of gate "${spec.name}": ${messageOf(error)}`,
        cause: "request_failed",
      });
    }
    const recommendation = (request as { recommendation?: { verdict?: string; reason?: string } })
      .recommendation;
    if (spec.requireRecommendation && recommendation?.verdict !== "approve") {
      const bypass: EventPayload = {
        type: "gate_bypassed",
        gate: spec.name,
        request,
        reason: recommendation?.reason ?? "The request does not recommend approving.",
      };
      const onNo = spec.onNotRecommended!;
      const attempts = policyOf(state).maxStageAttempts;
      const payloads = sendBack(state, bypass, spec.name, onNo, attempts);
      return commitBeforeEffect(driver, state, payloads);
    }
    return write({ type: "gate_opened", gate: spec.name, request });
  }

  function runStage(
    driver: Driver,
    state: WorkflowState<Input>,
  ): Promise<WorkflowState<Input> | null> {
    const spec = workflow.stage(state.currentStage);
    switch (spec.kind) {
      case "gate":
        return openGate(driver, state, spec);
      case "agent":
        return runAgent(driver, state, spec);
      case "check":
        return runCheck(driver, state, spec);
      case "action":
        return runAction(driver, state, spec);
      case "terminal":
        return Promise.resolve(state);
    }
  }

  /**
   * Takes the drive at the epoch of `from` and runs transitions until the run pauses, ends or is handed to somebody else; `once`
   * stops after one. A transition that lost the race to write is looked at again, if the drive is still here.
   */
  async function drive(from: WorkflowState<Input>, once = false): Promise<WorkflowState<Input>> {
    const driver: Driver = { runId: from.runId, epoch: from.driveSeq };
    let state = from;
    let steps = 0;
    let conflicts = 0;
    while (state.status === "running" && drives(state, driver)) {
      if (steps === MAX_STEPS)
        throw new InvariantError(
          `More than ${MAX_STEPS} steps without a pause: a gate's rework may loop.`,
        );
      const next = await runStage(driver, state);
      if (!next) {
        if (++conflicts >= CONFLICT_ATTEMPTS) throw new ConcurrencyError(driver.runId);
        state = await load(driver.runId);
        continue;
      }
      state = next;
      if (once) break;
      steps++;
      conflicts = 0;
    }
    return state;
  }

  /** After the caller's own write passed it the drive. With a queue (`autoAdvance: false`) the queue drives instead. */
  const continueFrom = (written: WorkflowState<Input>) =>
    autoAdvance ? drive(written) : Promise.resolve(written);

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
        await transcripts?.begin(runId, parsed);
        return continueFrom(state);
      });
    },

    advance: (runId) => withLock(runId, async () => drive(await load(runId))),
    step: (runId) => withLock(runId, async () => drive(await load(runId), true)),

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
          const endsRun = "to" in transition && workflow.next(gate) === DONE;
          const decided: EventPayload = {
            type: "gate_decided",
            gate,
            decision,
            ...(endsRun && { endsRun }),
          };
          const payloads = sendBack(state, decided, gate, transition);
          let current: WorkflowState<Input>;
          try {
            current = await commit(state, runId, payloads);
          } catch (error) {
            if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
            continue;
          }
          return continueFrom(current);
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
          return continueFrom(answered);
        }
      }),

    resume: (runId, input) =>
      withLock(runId, async () => {
        for (let attempt = 1; ; attempt++) {
          const state = await load(runId);
          const held = state.heldRewind;
          const answer = input.heldSignal;
          if (state.status === "running") {
            // No answer to give: the recovery of an interrupted run, whose caller takes the drive.
            if (answer === undefined) return continueFrom(state);
            // An answer given again writes and drives nothing: the call that wrote it drives, or a recovery does.
            if (await wasAnswered(runId, input.by, answer)) return state;
          }
          if (
            answer !== undefined &&
            (state.status === "running" ||
              answer.seq !== held?.seq ||
              (answer.choice !== "apply" && answer.choice !== "dismiss"))
          )
            throw new HeldSignalError(
              runId,
              'no signal waiting now matches that answer. Read the run\'s state and answer "apply" or "dismiss".',
            );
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
              `a signal waits on "${state.currentStage}". Resume with heldSignal { choice, seq: state.heldRewind.seq }: "apply" if the action did not run (back to "${held.stage}"), else "dismiss".`,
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
          return continueFrom(resumed);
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
            renewsQuestion: true,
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
              {
                type: "signal_received",
                name: signal.name,
                key: signal.key,
                payload,
                isGuarded: true,
              },
            ]);
          } catch (error) {
            // Another writer got in between (a repeated delivery, or a step): look again.
            if (!(error instanceof ConcurrencyError) || attempt >= CONFLICT_ATTEMPTS) throw error;
            continue;
          }
          // Only a signal that sent the run back passed the drive to its sender: any other leaves it where it is.
          const hasRewound = recorded.driveSeq === recorded.lastSeq;
          return { state: hasRewound ? await continueFrom(recorded) : recorded, duplicate: false };
        }
      });
    },

    executeAction: (runId, stage) =>
      withLock(runId, async () => {
        let state = await load(runId);
        const spec = workflow.stage(stage);
        if (spec.kind !== "action") throw new InvariantError(`Stage "${stage}" is not an action.`);
        const driver: Driver = { runId, epoch: state.driveSeq };
        for (let attempt = 1; ; attempt++) {
          const next = await runAction(driver, state, spec);
          if (next) return next;
          if (attempt >= CONFLICT_ATTEMPTS) throw new ConcurrencyError(runId);
          state = await load(runId);
          // Somebody else drives the run now: the action is theirs.
          if (!drives(state, driver)) return state;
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
