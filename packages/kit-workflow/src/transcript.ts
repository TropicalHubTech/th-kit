import type { CompletionRequest, LoopCall, LoopExchange, LoopToolRun } from "@tropicalhub/kit-ai";
import { TranscriptScopeError } from "./errors.ts";
import type { EventStore } from "./store.ts";
import { reduceEvents } from "./reducer.ts";
import type {
  CostSummary,
  Decision,
  RunStatus,
  Workflow,
  WorkflowEvent,
  WorkflowState,
} from "./types.ts";

// The transcript of a run: what went into every model call and every tool, what came out, the final output of each stage, how
// the run ended and what it cost. It is the source of eval cases (`@tropicalhub/kit-eval`), and it is NOT telemetry.
//
// It is built from two records so nothing is stored twice. The event log (`EventStore`) already holds the input, the output of
// each stage, the gate decisions, the cost and how the run ended. The `TranscriptStore` below holds what the log does not and must
// not: the content of each model call and tool run, the locked context and the labels that arrive later. Content stays out of
// the event log on purpose: the engine reads that log again before every model and tool call, so a log that carries prompts would
// make each step slower as the run grows.
//
// Isolation: every record belongs to a `scope`, an opaque string the consumer chooses (a tenant, an account, a workspace). A run
// has one scope for good; reading a run through another scope returns nothing. Secrets never enter: everything passes a redactor
// before it is stored.

/** The record a run keeps besides its event log. Everything in it has been redacted. */
export type TranscriptEntry =
  /** Written once, when the run starts: what the consumer locked for the run (rules, versions, identifiers). */
  | { type: "context"; context: unknown }
  /** One model call: what it was asked and what it answered, or how it failed. */
  | {
      type: "exchange";
      stage: string;
      /** `seq` of the `stage_started` event this call belongs to: the same attempt number can come back after a rework. */
      stageSeq: number;
      attempt: number;
      step: number;
      request: RecordedRequest;
      completion?: RecordedCompletion;
      failure?: string;
    }
  /** One tool the model asked for. */
  | {
      type: "tool_run";
      stage: string;
      stageSeq: number;
      attempt: number;
      step: number;
      callId: string;
      name: string;
      input: unknown;
      outcome: string;
      output?: unknown;
    }
  /** What happened to the run later (a message was sent, a person reopened it, a change was reverted), by whoever knows. */
  | { type: "label"; name: string; value: unknown; by?: string };

/** The request of a call as it was sent, without what only the provider needs back (`replay`). */
export type RecordedRequest = Omit<CompletionRequest, "messages"> & {
  messages: { role: string; content: string; [key: string]: unknown }[];
  /** Anything else the consumer's provider reads from the request (an effort level, a tag). */
  [key: string]: unknown;
};

export interface RecordedCompletion {
  content: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsdMicros: number;
  isEstimated: boolean;
  toolCalls?: { id: string; name: string; input: unknown }[];
}

export type TranscriptRecord = TranscriptEntry & { runId: string; seq: number; at: string };

/**
 * Where the content of runs is kept, append only, one record per entry. Implementations: `createMemoryTranscriptStore` and
 * `createPostgresTranscriptStore` (`@tropicalhub/kit-workflow/postgres`); `runTranscriptStoreConformance` checks any other.
 */
export interface TranscriptStore {
  /**
   * Appends atomically and assigns `seq` (1, 2, ...). A run belongs to the scope of its first write for good: another scope
   * throws `TranscriptScopeError` and writes nothing.
   */
  append(
    scope: string,
    runId: string,
    entries: readonly TranscriptEntry[],
  ): Promise<TranscriptRecord[]>;
  /** The records of the run in `seq` order, as copies. Empty for an unknown run and for a run that belongs to another scope. */
  load(scope: string, runId: string): Promise<TranscriptRecord[]>;
  /** The runs of one scope. Never lists another scope's. */
  listRunIds(scope: string): Promise<string[]>;
}

/** An in-process store: same rules as the Postgres one, single process only. */
export function createMemoryTranscriptStore(options: { now?: () => Date } = {}): TranscriptStore {
  const now = options.now ?? (() => new Date());
  const runs = new Map<string, { scope: string; records: TranscriptRecord[] }>();
  return {
    async append(scope, runId, entries) {
      const run = runs.get(runId) ?? { scope, records: [] };
      if (run.scope !== scope) throw new TranscriptScopeError(runId);
      if (entries.length === 0) return [];
      const at = now().toISOString();
      const created = entries.map((entry, index): TranscriptRecord => ({
        ...structuredClone(entry),
        runId,
        seq: run.records.length + index + 1,
        at,
      }));
      run.records.push(...created);
      runs.set(runId, run);
      return structuredClone(created);
    },
    async load(scope, runId) {
      const run = runs.get(runId);
      return run && run.scope === scope ? structuredClone(run.records) : [];
    },
    async listRunIds(scope) {
      return [...runs].filter(([, run]) => run.scope === scope).map(([runId]) => runId);
    },
  };
}

// ---- redaction ----

/** Returns a copy of any JSON-like value with everything sensitive masked. Never changes its input. */
export type Redactor = (value: unknown) => unknown;

export const REDACTED = "[redacted]";

const KEY_WORDS =
  "secret|token|passw(?:or)?d|passwd|api[-_]?key|authorization|cookie|credential|private[-_]?key|bearer|session[-_]?id";

/** Object keys whose text value is masked whatever it says (numbers are never masked: a token count is not a token). */
export const DEFAULT_SECRET_KEYS = new RegExp(KEY_WORDS, "i");

/** Strings shaped like the credentials of common services, masked inside any text. */
export const DEFAULT_SECRET_PATTERNS: readonly RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bpat-[a-z0-9]{2,5}-[0-9a-f-]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

/** Credentials that travel inside text: a JSON pair like `"password": "x"` (a tool result is text to the model) and `user:pw@host`. */
const TEXT_PAIRS: readonly { pattern: RegExp; replacement: string }[] = [
  {
    pattern: new RegExp(
      `("[A-Za-z0-9_-]*(?:${KEY_WORDS})[A-Za-z0-9_-]*"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`,
      "gi",
    ),
    replacement: `$1"${REDACTED}"`,
  },
  { pattern: /(\bhttps?:\/\/[^\s/:@]+:)[^\s/@]+@/g, replacement: `$1${REDACTED}@` },
];

/** Where the text of a schema is: its property names are names of things, not secrets. */
const SCHEMA_KEYS = new Set(["schema", "inputSchema", "outputSchema", "jsonSchema"]);

export interface RedactorOptions {
  /** Keys to mask by name, in addition to `DEFAULT_SECRET_KEYS`. */
  keys?: RegExp;
  /** Patterns masked inside strings, in addition to `DEFAULT_SECRET_PATTERNS`. */
  patterns?: readonly RegExp[];
  /** Exact secret values the consumer holds (a vault's values): masked wherever they appear, in any string. */
  values?: readonly string[];
  /** The deepest nesting walked; anything deeper is masked. Default 40. */
  maxDepth?: number;
  /** The most values walked in one call; the rest is masked, so a hostile shape cannot stall a run. Default 200000. */
  maxNodes?: number;
}

const escapeForPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const globally = (pattern: RegExp): RegExp =>
  pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`);

/**
 * The redactor every transcript uses. Options only add masking: the defaults are always on. Strings are masked by shape and by the
 * exact values you hold, text values under secret-like keys are masked whole, and a string that a database cannot store (a NUL, a
 * lone surrogate) is made storable.
 */
export function createRedactor(options: RedactorOptions = {}): Redactor {
  const keys = options.keys
    ? new RegExp(`(?:${DEFAULT_SECRET_KEYS.source})|(?:${options.keys.source})`, "i")
    : DEFAULT_SECRET_KEYS;
  const maxDepth = options.maxDepth ?? 40;
  const maxNodes = options.maxNodes ?? 200_000;
  const known = (options.values ?? []).filter((value) => value.length >= 4);
  const patterns = [
    ...DEFAULT_SECRET_PATTERNS,
    ...(options.patterns ?? []).map(globally),
    ...known.map((value) => new RegExp(escapeForPattern(value), "g")),
  ];
  const maskText = (text: string): string => {
    let masked = text.replaceAll("\u0000", "").toWellFormed();
    for (const { pattern, replacement } of TEXT_PAIRS)
      masked = masked.replace(pattern, replacement);
    return patterns.reduce((current, pattern) => current.replace(pattern, REDACTED), masked);
  };
  return (value) => {
    let nodes = 0;
    const ancestors = new Set<object>();
    // A value reached twice (a shared reference) is walked once per way of being walked: a diamond-shaped value costs its size.
    const done = new Map<object, unknown[]>();
    const walk = (item: unknown, depth: number, inSecret: boolean, inSchema: boolean): unknown => {
      if (++nodes > maxNodes) return REDACTED;
      if (typeof item === "string") return inSecret ? REDACTED : maskText(item);
      if (typeof item === "bigint") return item.toString();
      if (item === null || typeof item !== "object")
        return typeof item === "function" || typeof item === "symbol" ? undefined : item;
      if (depth > maxDepth) return REDACTED;
      if (ancestors.has(item)) return "[circular]";
      if (item instanceof Date) return Number.isNaN(item.getTime()) ? null : item.toISOString();
      if (item instanceof Error) return { name: item.name, message: maskText(item.message) };
      const mode = (inSecret ? 1 : 0) + (inSchema ? 2 : 0);
      const memo = done.get(item);
      if (memo && mode in memo) return memo[mode];
      ancestors.add(item);
      let copy: unknown;
      if (Array.isArray(item))
        copy = item.map((entry) => walk(entry, depth + 1, inSecret, inSchema));
      else {
        const object: Record<string, unknown> = {};
        for (const [key, entry] of Object.entries(item)) {
          const secret =
            inSecret || (!inSchema && entry !== null && entry !== undefined && keys.test(key));
          Object.defineProperty(object, key, {
            value: walk(entry, depth + 1, secret, inSchema || SCHEMA_KEYS.has(key)),
            enumerable: true,
            writable: true,
            configurable: true,
          });
        }
        copy = object;
      }
      ancestors.delete(item);
      const stored = memo ?? [];
      stored[mode] = copy;
      done.set(item, stored);
      return copy;
    };
    return walk(value, 0, false, false);
  };
}

// ---- what the engine records ----

/** How a workflow engine records transcripts: `createWorkflowEngine({ ..., transcript })`. */
export interface TranscriptConfig<Input = any> {
  store: TranscriptStore;
  /** The isolation key of the run, from its input. It must never change for a run. */
  scope: (input: Input) => string;
  /** What to lock into the run's record when it starts, besides its input (rules, versions, identifiers). JSON-like. */
  context?: (input: Input) => unknown;
  /**
   * Fields the consumer's provider adds to a request on its own, outside the loop (an effort level, a tag), merged into the
   * recorded request of each model call of the stage so a replay can send the same. JSON-like.
   */
  requestExtras?: (state: WorkflowState<Input>, stage: string) => Record<string, unknown>;
  /** Applied to everything before it is stored. Default `createRedactor()`. */
  redact?: Redactor;
  /** A write that failed. The run goes on: a transcript that cannot be written never fails a run. Default `console.error`. */
  onError?: (error: unknown, runId: string) => void;
}

const dropReplay = (messages: readonly object[]) =>
  messages.map((message) => {
    const { replay: _replay, ...kept } = message as Record<string, unknown>;
    return kept;
  });

/** The exchange of one model call and the tools it asked for, ready to append. */
export function exchangeEntries(
  at: { stage: string; stageSeq: number; attempt: number },
  extras: Record<string, unknown>,
  exchanges: readonly LoopExchange[],
  calls: readonly LoopCall[],
  toolRuns: readonly LoopToolRun[],
): TranscriptEntry[] {
  const entries: TranscriptEntry[] = [];
  for (const exchange of exchanges) {
    const call = calls.find((entry) => entry.step === exchange.step);
    const { completion } = exchange;
    entries.push({
      type: "exchange",
      ...at,
      step: exchange.step,
      request: {
        ...extras,
        ...exchange.request,
        messages: dropReplay(exchange.request.messages),
      } as RecordedRequest,
      ...(completion
        ? {
            completion: {
              content: completion.content,
              model: call?.model ?? completion.model,
              inputTokens: call?.inputTokens ?? completion.inputTokens ?? 0,
              outputTokens: call?.outputTokens ?? completion.outputTokens ?? 0,
              costUsdMicros: call?.costMicros ?? completion.costMicros ?? 0,
              isEstimated: call?.isEstimated ?? false,
              ...(completion.toolCalls?.length ? { toolCalls: completion.toolCalls } : {}),
            },
          }
        : {}),
      ...(exchange.failure ? { failure: exchange.failure } : {}),
    });
    for (const run of toolRuns.filter((entry) => entry.step === exchange.step))
      entries.push({
        type: "tool_run",
        ...at,
        step: run.step,
        callId: run.callId,
        name: run.name,
        input: run.input,
        outcome: String(run.outcome),
        ...("output" in run && run.output !== undefined ? { output: run.output } : {}),
      });
  }
  return entries;
}

export interface TranscriptRecorder<Input> {
  /** What the consumer's provider adds to the requests of a stage. */
  extrasOf(state: WorkflowState<Input>, stage: string): Record<string, unknown>;
  /** Tells `onError` about a failure while recording that must not fail the run. */
  report(error: unknown, runId: string): void;
  /** Writes the context entry. Called once, right after `run_started`. */
  begin(runId: string, input: Input): Promise<void>;
  /** Appends entries for a run (they are redacted here). */
  write(runId: string, input: Input, entries: readonly TranscriptEntry[]): Promise<void>;
}

export function createTranscriptRecorder<Input>(
  config: TranscriptConfig<Input>,
): TranscriptRecorder<Input> {
  const redact = config.redact ?? createRedactor();
  const onError =
    config.onError ??
    ((error: unknown, runId: string) => console.error(`transcript of ${runId} not written`, error));
  const append = async (runId: string, input: Input, entries: readonly TranscriptEntry[]) => {
    try {
      await config.store.append(
        config.scope(input),
        runId,
        entries.map((entry) => redact(entry) as TranscriptEntry),
      );
    } catch (error) {
      onError(error, runId);
    }
  };
  return {
    extrasOf: (state, stage) => {
      try {
        return config.requestExtras?.(state, stage) ?? {};
      } catch (error) {
        onError(error, state.runId);
        return {};
      }
    },
    begin: async (runId, input) => {
      let context: unknown = null;
      try {
        context = config.context?.(input) ?? null;
      } catch (error) {
        onError(error, runId);
      }
      await append(runId, input, [{ type: "context", context }]);
    },
    report: onError,
    write: (runId, input, entries) =>
      entries.length === 0 ? Promise.resolve() : append(runId, input, entries),
  };
}

/** A later fact about a run (the consumer knows it, the engine does not): a new record, never an edit of an old one. */
export async function labelTranscript(
  config: Pick<TranscriptConfig, "store" | "redact">,
  scope: string,
  runId: string,
  label: { name: string; value: unknown; by?: string },
): Promise<void> {
  const redact = config.redact ?? createRedactor();
  await config.store.append(scope, runId, [
    { type: "label", ...(redact(label) as { name: string; value: unknown; by?: string }) },
  ]);
}

// ---- reading ----

export interface ToolRunTranscript {
  callId: string;
  name: string;
  input: unknown;
  outcome: string;
  output?: unknown;
}

export interface ExchangeTranscript {
  step: number;
  request: RecordedRequest;
  completion?: RecordedCompletion;
  failure?: string;
  tools: ToolRunTranscript[];
}

export interface AttemptTranscript {
  attempt: number;
  /** `seq` of the `stage_started` event of the attempt. */
  startSeq: number;
  startedAt: string;
  exchanges: ExchangeTranscript[];
  /** How the attempt ended: its output was accepted, it failed (with why), or the log has no end for it. */
  end:
    | { type: "completed"; output: unknown }
    | { type: "failed"; kind: string; reason: string }
    | { type: "open" };
}

export interface StageTranscript {
  stage: string;
  attempts: AttemptTranscript[];
}

export interface GateOutcome {
  gate: string;
  decision: Decision;
}

export interface Transcript<Input = unknown> {
  runId: string;
  scope: string;
  workflow: string;
  version: string | undefined;
  /** The run's input, from the log. */
  input: Input;
  /** What the consumer locked for the run when it started. */
  context: unknown;
  /** Stages in the order they first started. */
  stages: StageTranscript[];
  /** The output each stage still stands on (what the run went on with), by stage. */
  outputs: Record<string, unknown>;
  outcome: {
    status: RunStatus;
    /** Set while the run waits at a gate. */
    pendingGate: string | null;
    /** The decisions people took at gates, in order. */
    decisions: GateOutcome[];
    intervention: { stage: string; reason: string; cause: string } | null;
  };
  /** Later facts the consumer recorded, in order. */
  labels: { name: string; value: unknown; by?: string; at: string }[];
  cost: CostSummary;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

/** Joins the event log and the transcript records of one run into one immutable transcript. */
export function assembleTranscript<Input>(
  workflow: Workflow<Input>,
  events: readonly WorkflowEvent[],
  records: readonly TranscriptRecord[],
  scope: string,
): Transcript<Input> | null {
  const state: WorkflowState<Input> | null = reduceEvents(workflow, events);
  const contextRecord = records.find((record) => record.type === "context");
  if (!state || !contextRecord || contextRecord.type !== "context") return null;

  const stages = new Map<string, StageTranscript>();
  const attemptsBySeq = new Map<number, AttemptTranscript>();
  const decisions: GateOutcome[] = [];
  for (const event of events) {
    if (event.type === "stage_started") {
      const attempt: AttemptTranscript = {
        attempt: event.attempt,
        startSeq: event.seq,
        startedAt: event.at,
        exchanges: [],
        end: { type: "open" },
      };
      attemptsBySeq.set(event.seq, attempt);
      const stage = stages.get(event.stage) ?? { stage: event.stage, attempts: [] };
      stage.attempts.push(attempt);
      stages.set(event.stage, stage);
    } else if (event.type === "stage_failed") {
      const open = latestOpen(stages.get(event.stage));
      if (open) open.end = { type: "failed", kind: event.kind, reason: event.reason };
    } else if (event.type === "stage_completed") {
      const open = latestOpen(stages.get(event.stage));
      if (open) open.end = { type: "completed", output: event.output };
    } else if (event.type === "gate_decided")
      decisions.push({ gate: event.gate, decision: event.decision });
  }

  const labels: Transcript["labels"] = [];
  const exchangeAt = new Map<string, ExchangeTranscript>();
  for (const record of records) {
    if (record.type === "label")
      labels.push({
        name: record.name,
        value: record.value,
        ...(record.by === undefined ? {} : { by: record.by }),
        at: record.at,
      });
    else if (record.type === "exchange") {
      const attempt = attemptsBySeq.get(record.stageSeq);
      if (!attempt) continue;
      const exchange: ExchangeTranscript = {
        step: record.step,
        request: record.request,
        ...(record.completion ? { completion: record.completion } : {}),
        ...(record.failure ? { failure: record.failure } : {}),
        tools: [],
      };
      attempt.exchanges.push(exchange);
      exchangeAt.set(`${record.stageSeq}:${record.step}`, exchange);
    } else if (record.type === "tool_run") {
      exchangeAt.get(`${record.stageSeq}:${record.step}`)?.tools.push({
        callId: record.callId,
        name: record.name,
        input: record.input,
        outcome: record.outcome,
        ...(record.output === undefined ? {} : { output: record.output }),
      });
    }
  }

  return deepFreeze({
    runId: state.runId,
    scope,
    workflow: state.workflow,
    version: state.version,
    input: structuredClone(state.input),
    context: contextRecord.context,
    stages: [...stages.values()],
    outputs: structuredClone(state.outputs),
    outcome: {
      status: state.status,
      pendingGate: state.pendingGate?.gate ?? null,
      decisions,
      intervention: state.intervention
        ? {
            stage: state.intervention.stage,
            reason: state.intervention.reason,
            cause: state.intervention.cause,
          }
        : null,
    },
    labels,
    cost: structuredClone(state.cost),
  });
}

const latestOpen = (stage: StageTranscript | undefined): AttemptTranscript | undefined =>
  stage?.attempts.findLast((attempt) => attempt.end.type === "open");

export interface ReadTranscriptDeps<Input> {
  workflow: Workflow<Input>;
  events: EventStore;
  transcripts: TranscriptStore;
  /**
   * The same `scope` function the engine records with. When given, a run is read only if its input says it belongs to the scope
   * asked for, so a run that another scope claimed first in the transcript store is never read as this one's.
   */
  scopeOf?: (input: Input) => string;
  /** Applied to the assembled transcript (the event log holds input and outputs the transcript store never saw). Default `createRedactor()`. */
  redact?: Redactor;
}

/** The transcript of a run, or null when the run has none in this scope (unknown, or another scope's). */
export async function readTranscript<Input>(
  deps: ReadTranscriptDeps<Input>,
  scope: string,
  runId: string,
): Promise<Transcript<Input> | null> {
  const [records, events] = await Promise.all([
    deps.transcripts.load(scope, runId),
    deps.events.load(runId),
  ]);
  if (records.length === 0 || events.length === 0) return null;
  const transcript = assembleTranscript(deps.workflow, events, records, scope);
  if (!transcript) return null;
  if (deps.scopeOf && deps.scopeOf(transcript.input) !== scope) return null;
  return deepFreeze((deps.redact ?? createRedactor())(transcript) as Transcript<Input>);
}

/** Every transcript of one scope that can be read, in run order. */
export async function listTranscripts<Input>(
  deps: ReadTranscriptDeps<Input>,
  scope: string,
): Promise<Transcript<Input>[]> {
  const found: Transcript<Input>[] = [];
  for (const runId of await deps.transcripts.listRunIds(scope)) {
    const transcript = await readTranscript(deps, scope, runId);
    if (transcript) found.push(transcript);
  }
  return found;
}
