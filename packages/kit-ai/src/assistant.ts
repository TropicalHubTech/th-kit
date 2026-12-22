import {
  isValid,
  runTool,
  type JsonSchema,
  type ToolContext,
  type ToolDefinition,
} from "@tropicalhub/kit-tools";
import {
  buildPrompt,
  createRecitationCheck,
  containsCodeOrLink,
  newCanary,
  rulesTextOf,
  stripFence,
  type HistoryTurn,
  type WrapOptions,
} from "./guard.ts";
import type { CostLedger, FeatureDefaults, ReserveRefusal } from "./ledger.ts";
import { attachedCharactersOf, estimateLoopCostMicros, runToolLoop, type ToolRun } from "./loop.ts";
import { defaultPricing, type Pricing } from "./pricing.ts";
import { defaultScreen, type Screen } from "./screen.ts";
import type { AiProvider, CompletionRequest } from "./types.ts";

// The declaration of an assistant. Everything that differs between two assistants is a field here; everything that is the same
// (screening, the cost ledger, the loop, the defenses, the order of the steps) is the base's code and is never copied.
// `defineAssistant` checks the declaration when the process starts and refuses to start on an incomplete one.

export interface ValidationContext {
  /** What the person typed in this conversation (an amount they wrote themselves may be echoed, nothing else). */
  userTexts: readonly string[];
  /** The control code of the system prompt. */
  canary: string;
  /** The static rules of the prompt. */
  rulesText: string;
  /** Every tool run for this answer, preloaded or asked by the model, with what it returned. */
  toolRuns: readonly ToolRun[];
}

export type OutputVerdict<Output> = { ok: true; value: Output } | { ok: false; reason: string };

export interface PreloadInput {
  /** The person's messages in this conversation, oldest first; the last one is the question. */
  texts: readonly string[];
}

/** A tool the assistant may use. `preload` runs it before the first call and puts `section` into the prompt. */
export interface ToolUse {
  tool: ToolDefinition;
  preload?: {
    input(input: PreloadInput): unknown;
    /** The prompt block for what the tool returned. */
    section(output: unknown): string;
  };
  /** Whether the model itself may ask for the tool. Default true; false for a tool that is only preloaded. */
  onDemand?: boolean;
}

export interface AssistantLimits {
  /** Most model calls per answer (1: the answer itself, no tools asked by the model). */
  maxSteps: number;
  maxOutputTokens: number;
  temperature: number;
  /** Turns of history the model reads. */
  historyLimit: number;
}

export interface AssistantDeclaration<
  Output,
  Context extends ToolContext = ToolContext,
  History = unknown,
> {
  /** Unique key: the ledger's feature key, the admin switch, the log field. */
  key: string;
  /**
   * The model that answers, or the route of `createModelRouter` ("@tropicalhub/kit-ai/router"), which brings the fallback. The
   * admin's choice in the switch wins; without either, the provider's default.
   */
  model?: string;
  /** Name of the answer's JSON schema. */
  schemaName: string;
  /** Role, tone and what to do. The base adds the defenses and the control code. */
  instructions: string;
  /** What it never does, one rule per line. */
  scopeRules?: readonly string[];
  /** `public` (anyone may talk to it: no tool may need a principal) or `authenticated`. */
  audience: "public" | "authenticated";
  tools: readonly ToolUse[];
  output: {
    schema: JsonSchema;
    /** The last wall: whatever the model wrote is data until this accepts it (and reduces it to what may be shown). */
    validate(raw: string, context: ValidationContext): OutputVerdict<Output>;
    /** Runs after validation (a recommended record that vanished meanwhile is dropped). */
    finalize?(value: Output, context: Context): Promise<Output>;
    /** Rejects an answer that contains code, markup or a link. Default false. */
    forbidLinks?: boolean;
    /**
     * What may be shown while the model is still writing it (`AnswerDeps.onText`), before `validate` has seen the answer:
     * `streamedField("reply")` from "@tropicalhub/kit-ai/streaming". Name a free text for the person, never an id, an amount
     * or a decision.
     */
    stream?: StreamedOutput;
  };
  /** The cheap look at the person's text before any paid call; a refusal costs nothing. Default: the kit's English rules. */
  screen?: Screen;
  limits: AssistantLimits;
  defaults: FeatureDefaults;
  /** Extra text after one of its own past turns in the history. */
  historyNote?(turn: HistoryTurn<History>): string;
  wrap?: WrapOptions;
}

export interface Assistant<
  Output = unknown,
  Context extends ToolContext = ToolContext,
  History = unknown,
> extends AssistantDeclaration<Output, Context, History> {
  readonly rulesText: string;
  /** The tools the model may ask for. */
  readonly onDemandTools: readonly ToolDefinition[];
}

const fail = (key: string, problem: string): never => {
  throw new Error(`assistant "${key}": ${problem}`);
};

export function defineAssistant<
  Output,
  Context extends ToolContext = ToolContext,
  History = unknown,
>(
  declaration: AssistantDeclaration<Output, Context, History>,
): Assistant<Output, Context, History> {
  const key = declaration.key;
  if (!/^[a-z][a-z0-9_-]{1,40}$/.test(key))
    fail(key, "key must be lowercase letters, digits, - or _ (2 to 41 characters)");
  if (declaration.schemaName.trim() === "") fail(key, "schemaName is required");
  if (declaration.instructions.trim() === "")
    fail(key, "instructions (role and tone) are required");
  if (declaration.audience !== "public" && declaration.audience !== "authenticated")
    fail(key, 'audience must be "public" or "authenticated"');
  if (declaration.output.schema.type !== "object")
    fail(key, "the output schema must describe an object");
  if (typeof declaration.output.validate !== "function")
    fail(key, "output.validate is required: the model's text is never returned unchecked");
  const streamed = declaration.output.stream?.field;
  if (streamed !== undefined) {
    const properties = declaration.output.schema.properties as
      | Record<string, { type?: unknown }>
      | undefined;
    if (!([properties?.[streamed]?.type].flat() as unknown[]).includes("string"))
      fail(key, `output.stream field "${streamed}" must be a string field of the schema`);
  }
  const { limits, defaults } = declaration;
  if (!Number.isInteger(limits.maxSteps) || limits.maxSteps < 1 || limits.maxSteps > 8)
    fail(key, "limits.maxSteps must be a whole number from 1 to 8");
  if (!Number.isInteger(limits.maxOutputTokens) || limits.maxOutputTokens < 1)
    fail(key, "limits.maxOutputTokens must be positive");
  if (!(limits.temperature >= 0 && limits.temperature <= 1))
    fail(key, "limits.temperature must be from 0 to 1");
  if (!Number.isInteger(limits.historyLimit) || limits.historyLimit < 0)
    fail(key, "limits.historyLimit must be zero or more");
  if (!(defaults.monthlyCeilingUsdMicros >= 0) || !(defaults.scopeCeilingUsdMicros >= 0))
    fail(key, "a cost ceiling is required (zero means never)");
  if (defaults.subjectHourlyLimit < 1 || defaults.subjectDailyLimit < defaults.subjectHourlyLimit)
    fail(key, "per-subject limits: daily must be at least hourly, and hourly at least 1");
  const names = new Set<string>();
  for (const use of declaration.tools) {
    if (names.has(use.tool.name)) fail(key, `tool "${use.tool.name}" is listed twice`);
    names.add(use.tool.name);
    if (declaration.audience === "public" && use.tool.access === "authenticated")
      fail(
        key,
        `tool "${use.tool.name}" needs a signed-in principal but the assistant is open to everyone`,
      );
  }
  const onDemandTools = declaration.tools
    .filter((use) => use.onDemand !== false)
    .map((use) => use.tool);
  if (limits.maxSteps > 1 && onDemandTools.length === 0)
    fail(key, "maxSteps above 1 needs a tool the model may ask for");
  if (onDemandTools.length > 0 && limits.maxSteps < 2)
    fail(key, "a tool the model may ask for needs maxSteps of at least 2");
  return { ...declaration, rulesText: rulesTextOf(declaration), onDemandTools };
}

export interface AssistantRegistry {
  all(): readonly Assistant<any, any, any>[];
  byKey(key: string): Assistant<any, any, any> | undefined;
}

/** What must be unique across assistants: the key; a tool name means one tool. */
export function createAssistantRegistry(
  assistants: readonly Assistant<any, any, any>[],
): AssistantRegistry {
  const keys = new Set<string>();
  const toolsByName = new Map<string, ToolDefinition>();
  for (const assistant of assistants) {
    if (keys.has(assistant.key)) throw new Error(`two assistants share the key "${assistant.key}"`);
    keys.add(assistant.key);
    for (const use of assistant.tools) {
      const known = toolsByName.get(use.tool.name);
      if (known && known !== use.tool)
        throw new Error(`tool name "${use.tool.name}" is used by two different tools`);
      toolsByName.set(use.tool.name, use.tool);
    }
  }
  return {
    all: () => assistants,
    byKey: (key) => assistants.find((assistant) => assistant.key === key),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Running one answer.

export type AnswerFailure =
  | "refused"
  | "disabled"
  | "budget"
  | "rate_limited"
  | "provider"
  | "invalid_output"
  | "duplicate";

/** A text field of the answer shown while the model writes it (`streamedField` from "@tropicalhub/kit-ai/streaming"). */
export interface StreamedOutput {
  /** A top-level string field of the output schema. */
  readonly field: string;
  /** One answer: reads the raw JSON so far and shows what `isAllowed` lets through. */
  open(
    isAllowed: (text: string) => boolean,
    onText: (text: string) => void,
  ): { read(raw: string): void; takeBack(): void };
}

export interface AnswerDeps {
  provider: AiProvider;
  ledger: CostLedger;
  pricing?: Pricing;
  /** Structured log sink; keys are fixed (`assistant_call_failed`, `assistant_output_rejected`, `assistant_preload_failed`). */
  log?: (event: string, fields: Record<string, unknown>) => void;
  signal?: AbortSignal | undefined;
  /**
   * Shows the answer while it is written: the text of the `output.stream` field so far (all of it, not a delta), an empty
   * string to take it back (a new step, a failure, a rejected answer). The same leak and link checks run on it as it grows,
   * and its last words are held back until it closes so they can act first. The returned value is still the only answer. Must
   * not throw.
   */
  onText?: ((text: string) => void) | undefined;
  /** Test seam: a fixed control code. */
  canary?: () => string;
}

export interface AnswerInput<Context extends ToolContext = ToolContext, History = unknown> {
  /** Names this piece of work: the same reference never reserves (or pays) twice. */
  reference: string;
  /** The person's latest message. */
  question: string;
  /** Earlier turns, oldest first. */
  history?: readonly HistoryTurn<History>[];
  /** What tools run against: comes from your session, never from the model or the typed text. */
  context: Context;
  /** What the cost accumulates against besides the month (a conversation id). */
  scope?: string | null;
  /** Who is asking, for the per-subject limits. */
  subject?: string | null;
}

export interface AnswerUsage {
  steps: number;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  model: string;
}

export type AnswerResult<Output> =
  | { ok: true; value: Output; usage: AnswerUsage; toolRuns: ToolRun[] }
  | { ok: false; code: AnswerFailure; detail?: string };

const REFUSAL_CODE: Record<Exclude<ReserveRefusal, "duplicate">, AnswerFailure> = {
  disabled: "disabled",
  monthly: "budget",
  scope: "budget",
  rate_limited: "rate_limited",
};

/**
 * One answer, in the one order that is safe: screen (free) -> switch -> preload tools -> reserve cost -> tool loop -> settle ->
 * leak check -> schema -> your validate -> your finalize. A failure is a code, never the model's text or a technical message.
 */
export async function answer<Output, Context extends ToolContext, History = unknown>(
  assistant: Assistant<Output, Context, History>,
  deps: AnswerDeps,
  input: AnswerInput<Context, History>,
): Promise<AnswerResult<Output>> {
  const { provider, ledger, log } = deps;
  const pricing = deps.pricing ?? defaultPricing;
  const screen = assistant.screen ?? defaultScreen;
  const verdict = screen(input.question);
  if (!verdict.ok) return { ok: false, code: "refused", detail: verdict.reason };

  const feature = await ledger.getSwitch(assistant.key);
  if (!feature || !feature.enabled) return { ok: false, code: "disabled" };

  const history = input.history ?? [];
  const userTexts = [
    ...history.filter((turn) => turn.role === "user").map((turn) => turn.text),
    input.question,
  ];
  const preloadedRuns: ToolRun[] = [];
  const sections: string[] = [];
  for (const use of assistant.tools) {
    if (!use.preload) continue;
    const outcome = await runTool(
      use.tool,
      use.preload.input({ texts: userTexts.slice(-3) }),
      input.context,
    );
    if (!outcome.ok) {
      log?.("assistant_preload_failed", {
        assistant: assistant.key,
        tool: use.tool.name,
        reason: outcome.reason,
      });
      return { ok: false, code: "provider" };
    }
    preloadedRuns.push({ name: use.tool.name, outcome: "ok", output: outcome.output });
    sections.push(use.preload.section(outcome.output));
  }

  const canary = (deps.canary ?? newCanary)();
  const prompt = buildPrompt({
    instructions: assistant.instructions,
    scopeRules: assistant.scopeRules,
    hasTools: assistant.onDemandTools.length > 0,
    canary,
    sections,
    history,
    historyLimit: assistant.limits.historyLimit,
    historyNote: assistant.historyNote,
    question: input.question,
    ...(assistant.wrap ? { wrap: assistant.wrap } : {}),
  });
  const model = feature.model ?? assistant.model ?? provider.defaultModel;
  const request: CompletionRequest = {
    model,
    system: prompt.system,
    messages: prompt.messages,
    schemaName: assistant.schemaName,
    schema: assistant.output.schema as Record<string, unknown>,
    maxOutputTokens: assistant.limits.maxOutputTokens,
    temperature: assistant.limits.temperature,
    ...(assistant.onDemandTools.length > 0
      ? {
          tools: assistant.onDemandTools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema as Record<string, unknown>,
          })),
        }
      : {}),
  };
  // Everything that is sent is paid for: the texts, the answer's schema and the tools.
  let promptCharacters = prompt.system.length + attachedCharactersOf(request);
  for (const message of prompt.messages) promptCharacters += message.content.length;
  const reservedMicros = estimateLoopCostMicros(
    model,
    promptCharacters,
    assistant.limits.maxOutputTokens,
    assistant.limits.maxSteps,
    pricing,
  );

  const reservation = await ledger.reserve({
    featureKey: assistant.key,
    reference: input.reference,
    scope: input.scope ?? null,
    subject: input.subject ?? null,
    model,
    estimatedMicros: reservedMicros,
    requireEnabled: true,
  });
  if (!reservation.ok)
    return reservation.reason === "duplicate"
      ? { ok: false, code: "duplicate" }
      : { ok: false, code: REFUSAL_CODE[reservation.reason] };

  const shown =
    deps.onText &&
    assistant.output.stream?.open(
      (text) =>
        !text.includes(canary) &&
        !recitation(assistant)(text) &&
        !(assistant.output.forbidLinks && containsCodeOrLink(text)),
      deps.onText,
    );
  const loop = await runToolLoop({
    provider,
    request,
    tools: assistant.onDemandTools,
    toolContext: input.context,
    maxSteps: assistant.limits.maxSteps,
    budgetMicros: reservedMicros,
    pricing,
    signal: deps.signal,
    onText: shown?.read,
  });
  await ledger.settle(reservation.usageId, {
    outcome: loop.ok ? "ok" : "failed",
    inputTokens: loop.inputTokens,
    outputTokens: loop.outputTokens,
    costUsdMicros: loop.costMicros,
  });
  if (!loop.ok) {
    log?.("assistant_call_failed", {
      assistant: assistant.key,
      reference: input.reference,
      reason: loop.reason,
      code: loop.providerCode,
      steps: loop.steps,
    });
    return {
      ok: false,
      code:
        loop.reason === "budget"
          ? "budget"
          : loop.reason === "step_limit"
            ? "invalid_output"
            : "provider",
    };
  }

  const leakIn = (text: string): "leak" | "code_or_link" | null => {
    if (text.includes(canary) || recitation(assistant)(text)) return "leak";
    return assistant.output.forbidLinks && containsCodeOrLink(text) ? "code_or_link" : null;
  };
  const reject = (reason: string): AnswerResult<Output> => {
    shown?.takeBack();
    log?.("assistant_output_rejected", {
      assistant: assistant.key,
      reference: input.reference,
      reason,
    });
    return { ok: false, code: "invalid_output", detail: reason };
  };
  const leaked = leakIn(loop.content);
  if (leaked) return reject(leaked);
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFence(loop.content));
  } catch {
    return reject("not_json");
  }
  // Again on the text the person would read: an escape (`\/`, `\u003c`, `\n`) hides it from the look at the raw JSON.
  const hidden = leakIn(textsOf(parsed).join("\n"));
  if (hidden) return reject(hidden);
  if (!isValid(assistant.output.schema, parsed)) return reject("bad_shape");
  const checked = assistant.output.validate(loop.content, {
    userTexts,
    canary,
    rulesText: assistant.rulesText,
    toolRuns: [...preloadedRuns, ...loop.toolRuns],
  });
  if (!checked.ok) return reject(checked.reason);
  const value = assistant.output.finalize
    ? await assistant.output.finalize(checked.value, input.context)
    : checked.value;
  return {
    ok: true,
    value,
    toolRuns: [...preloadedRuns, ...loop.toolRuns],
    usage: {
      steps: loop.steps,
      inputTokens: loop.inputTokens,
      outputTokens: loop.outputTokens,
      costMicros: loop.costMicros,
      model,
    },
  };
}

/** Every string of a parsed answer, names of fields included. */
function textsOf(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsOf);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([name, inner]) => [name, ...textsOf(inner)]);
}

const recitations = new WeakMap<object, (text: string) => boolean>();
function recitation(assistant: Assistant<any, any, any>): (text: string) => boolean {
  let check = recitations.get(assistant);
  if (!check) {
    check = createRecitationCheck(assistant.rulesText);
    recitations.set(assistant, check);
  }
  return check;
}

/** Writes the assistant's first admin switch values; call once per assistant at boot. Never overwrites the admin's choices. */
export async function provisionAssistants(
  ledger: CostLedger,
  assistants: readonly Assistant<any, any, any>[],
): Promise<void> {
  for (const assistant of assistants) await ledger.ensure(assistant.key, assistant.defaults);
}
