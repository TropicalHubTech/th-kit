import {
  defineTool,
  type JsonSchema,
  type ToolAccess,
  type ToolContext,
  type ToolDefinition,
} from "@tropicalhub/kit-tools";
import {
  answer,
  type AnswerDeps,
  type AnswerResult,
  type AnswerUsage,
  type Assistant,
} from "./assistant.ts";
import type { CostLedger, ReserveInput, ReserveResult, SettleInput } from "./ledger.ts";
import type { HistoryTurn } from "./guard.ts";
import { limitFieldsOf, type LimitFields } from "./limit.ts";
import type { Pricing } from "./pricing.ts";
import type { AiProvider } from "./types.ts";
import type { ToolRun } from "./loop.ts";

// Subagents and fan-out: one assistant can hand work to specialist assistants, and several tasks can run together under
// one shared budget, one timeout and partial results. Every task still goes through `answer` (screening, ledger, defenses).

/** A ledger wrapper that enforces one shared ceiling across every assistant (feature key) of a group of tasks. */
export interface BudgetLedger extends CostLedger {
  /** Settled cost plus estimates still reserved, in millionths of a dollar. */
  spentMicros(): number;
}

export function createBudgetLedger(
  ledger: CostLedger,
  options: { limitUsdMicros: number },
): BudgetLedger {
  const limit = options.limitUsdMicros;
  if (!Number.isFinite(limit) || limit < 0)
    throw new TypeError("createBudgetLedger: limitUsdMicros must be a finite number, 0 or more");
  let committed = 0;
  const pending = new Map<string, number>();
  const settled = new Set<string>();
  return {
    spentMicros: () => committed,
    ensure: (key, defaults) => ledger.ensure(key, defaults),
    getSwitch: (key) => ledger.getSwitch(key),
    update: (key, patch, updateOptions) => ledger.update(key, patch, updateOptions),
    async reserve(input: ReserveInput): Promise<ReserveResult> {
      if (committed + input.estimatedMicros > limit) return { ok: false, reason: "scope" };
      committed += input.estimatedMicros;
      let result: ReserveResult;
      try {
        result = await ledger.reserve(input);
      } catch (error) {
        committed -= input.estimatedMicros;
        throw error;
      }
      if (!result.ok) {
        committed -= input.estimatedMicros;
        return result;
      }
      pending.set(result.usageId, input.estimatedMicros);
      return result;
    },
    async settle(usageId: string, result: SettleInput): Promise<void> {
      const estimate = pending.get(usageId);
      if (estimate !== undefined) {
        pending.delete(usageId);
        committed -= estimate;
      }
      if (estimate !== undefined) {
        if (settled.has(usageId)) return;
        settled.add(usageId);
        committed += result.costUsdMicros;
      }
      await ledger.settle(usageId, result);
    },
    monthSpentMicros: (key) => ledger.monthSpentMicros(key),
    callsToday: (key) => ledger.callsToday(key),
    detach: (input) => ledger.detach(input),
  };
}

export interface SubagentTask<Context extends ToolContext = ToolContext, Output = any> {
  /** Unique name inside the group; the result is reported under it. */
  key: string;
  assistant: Assistant<Output, Context, any>;
  question: string;
  context: Context;
  /** Text shown for a successful answer; default JSON for objects, or a reply/text string field. */
  text?: (value: Output) => string;
  history?: readonly HistoryTurn[];
  scope?: string | null;
  subject?: string | null;
  reference?: string;
}

export type SubagentStatus = "ok" | "failed" | "timeout" | "budget" | "aborted";

export interface SubagentResult {
  key: string;
  status: SubagentStatus;
  text: string | null;
  value?: unknown;
  errorCode?: string;
  detail?: string;
  /** Of a provider that said until when to wait, as on `AiProviderError`. */
  retryAt?: number;
  limitWindow?: string;
  isUsageLimit?: boolean;
  usage?: AnswerUsage;
  toolRuns?: ToolRun[];
}

export interface RunSubagentsDeps {
  provider: AiProvider;
  ledger: CostLedger;
  pricing?: Pricing;
  log?: AnswerDeps["log"];
}

export interface RunSubagentsOptions {
  /** Whole group time; on expiry every running task's signal is aborted. */
  timeoutMs?: number;
  /** Most tasks running at once. Default all of them. */
  concurrency?: number;
  /** Shared ceiling for the whole group, in millionths of a dollar. */
  budgetUsdMicros?: number;
  signal?: AbortSignal;
}

export interface RunSubagentsResult {
  results: SubagentResult[];
  costMicros: number;
  isTimedOut: boolean;
  isAborted: boolean;
}

const renderValue = (value: unknown): string => {
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    if (typeof record.reply === "string") return record.reply;
    if (typeof record.text === "string") return record.text;
  }
  return JSON.stringify(value);
};

/** Runs several assistant tasks side by side with a shared budget, one timeout and per-task results (partial on failure). */
export async function runSubagents<Context extends ToolContext = ToolContext>(
  tasks: readonly SubagentTask<Context>[],
  deps: RunSubagentsDeps,
  options: RunSubagentsOptions = {},
): Promise<RunSubagentsResult> {
  if (!Array.isArray(tasks)) throw new TypeError("runSubagents: tasks must be a list");
  const seen = new Set<string>();
  for (const task of tasks) {
    if (typeof task.key !== "string" || task.key.trim() === "")
      throw new TypeError("runSubagents: every task needs a non-empty key");
    if (seen.has(task.key))
      throw new TypeError(`runSubagents: task key "${task.key}" is declared twice`);
    seen.add(task.key);
    if (typeof task.question !== "string" || task.question.trim() === "")
      throw new TypeError(`runSubagents: task "${task.key}" needs a question`);
  }
  const concurrency = options.concurrency ?? Math.max(1, tasks.length);
  if (!Number.isInteger(concurrency) || concurrency < 1)
    throw new TypeError("runSubagents: concurrency must be a whole number, 1 or more");
  const timeoutMs = options.timeoutMs;
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0))
    throw new TypeError("runSubagents: timeoutMs must be a positive number");
  if (
    options.budgetUsdMicros !== undefined &&
    (!Number.isFinite(options.budgetUsdMicros) || options.budgetUsdMicros < 0)
  )
    throw new TypeError("runSubagents: budgetUsdMicros must be a finite number, 0 or more");

  const ledger =
    options.budgetUsdMicros === undefined
      ? deps.ledger
      : createBudgetLedger(deps.ledger, { limitUsdMicros: options.budgetUsdMicros });
  const controller = new AbortController();
  let isTimedOut = false;
  let isAborted = options.signal?.aborted ?? false;
  const onAbort = () => {
    isAborted = true;
    controller.abort(options.signal?.reason);
  };
  if (options.signal) {
    if (options.signal.aborted) controller.abort(options.signal.reason);
    else options.signal.addEventListener("abort", onAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs !== undefined)
    timer = setTimeout(() => {
      isTimedOut = true;
      controller.abort(new DOMException("subagents timed out", "TimeoutError"));
    }, timeoutMs);
  const groupId = crypto.randomUUID();
  const results: SubagentResult[] = [];
  let next = 0;

  const runOne = async (task: SubagentTask<Context>, index: number): Promise<SubagentResult> => {
    const answerDeps: AnswerDeps = {
      provider: deps.provider,
      ledger,
      ...(deps.pricing ? { pricing: deps.pricing } : {}),
      ...(deps.log ? { log: deps.log } : {}),
      signal: controller.signal,
    };
    let result: AnswerResult<any>;
    try {
      result = await answer(task.assistant, answerDeps, {
        reference: task.reference ?? `subagent:${groupId}:${index}:${task.key}`,
        question: task.question,
        ...(task.history ? { history: task.history } : {}),
        context: task.context,
        scope: task.scope ?? null,
        subject: task.subject ?? null,
      });
    } catch (error) {
      return {
        key: task.key,
        status: isTimedOut ? "timeout" : isAborted ? "aborted" : "failed",
        text: null,
        errorCode: "unavailable",
        ...(error instanceof Error ? { detail: error.message } : {}),
        ...limitFieldsOf(error),
      };
    }
    if (result.ok) {
      const text = task.text ? task.text(result.value) : renderValue(result.value);
      return {
        key: task.key,
        status: "ok",
        text,
        value: result.value,
        usage: result.usage,
        toolRuns: result.toolRuns,
      };
    }
    const status: SubagentStatus =
      result.code === "budget"
        ? "budget"
        : isTimedOut
          ? "timeout"
          : isAborted
            ? "aborted"
            : "failed";
    const detail = "detail" in result ? result.detail : undefined;
    return {
      key: task.key,
      status,
      text: null,
      errorCode: result.code,
      ...(detail === undefined ? {} : { detail }),
      ...limitFieldsOf(result),
    };
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      if (index >= tasks.length) return;
      results[index] = await runOne(tasks[index] as SubagentTask<Context>, index);
    }
  };
  try {
    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker()),
    );
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
  return {
    results,
    costMicros: results.reduce((sum, result) => sum + (result.usage?.costMicros ?? 0), 0),
    isTimedOut,
    isAborted,
  };
}

export class SubagentError extends Error {
  readonly code: string;
  readonly detail?: string;
  readonly retryAt?: number;
  readonly limitWindow?: string;
  readonly isUsageLimit?: boolean;
  constructor(code: string, detail?: string, limit: LimitFields = {}) {
    super(detail ?? code);
    this.name = "SubagentError";
    this.code = code;
    if (detail !== undefined) this.detail = detail;
    Object.assign(this, limit);
  }
}

export interface SubagentToolOptions<Output> {
  assistant: Assistant<Output, any, any>;
  provider: AiProvider;
  ledger: CostLedger;
  pricing?: Pricing;
  name?: string;
  title?: string;
  description?: string;
  access?: ToolAccess;
  text?: (value: Output) => string;
  /** Time limit for one delegation; the model call is aborted on expiry. */
  timeoutMs?: number;
  log?: AnswerDeps["log"];
}

const defaultToolName = (key: string): string => {
  let base = key.toLowerCase().replace(/[^a-z0-9_]/g, "_");
  if (!/^[a-z]/.test(base)) base = `ask_${base}`;
  if (base.length < 3) base = `${base}_agent`;
  return base.slice(0, 41);
};

/** A `kit-tools` tool that delegates a self-contained question to an assistant (a subagent) and returns its answer. */
export function createSubagentTool<Output, Context extends ToolContext = ToolContext>(
  options: SubagentToolOptions<Output>,
): ToolDefinition<{ question: string }, { text: string }, Context> {
  if (
    options.timeoutMs !== undefined &&
    (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)
  )
    throw new TypeError("createSubagentTool: timeoutMs must be a positive number");
  const outputSchema: JsonSchema = {
    type: "object",
    additionalProperties: false,
    required: ["text"],
    properties: { text: { type: "string" } },
  };
  return defineTool<{ question: string }, { text: string }, Context>({
    name: options.name ?? defaultToolName(options.assistant.key),
    ...(options.title ? { title: options.title } : {}),
    description:
      options.description ??
      `Asks the ${options.assistant.key} subagent a self-contained question and returns its answer.`,
    access: options.access ?? "authenticated",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["question"],
      properties: { question: { type: "string", minLength: 1, maxLength: 4000 } },
    },
    outputSchema,
    async execute(input, context, execution) {
      // The parent giving up stops the subagent too: its calls are paid.
      const limits = [
        ...(options.timeoutMs === undefined ? [] : [AbortSignal.timeout(options.timeoutMs)]),
        ...(execution ? [execution.signal] : []),
      ];
      const signal = limits.length > 0 ? AbortSignal.any(limits) : undefined;
      const result = await answer(
        options.assistant,
        {
          provider: options.provider,
          ledger: options.ledger,
          ...(options.pricing ? { pricing: options.pricing } : {}),
          ...(options.log ? { log: options.log } : {}),
          ...(signal ? { signal } : {}),
        },
        {
          reference: `subagent:${options.assistant.key}:${crypto.randomUUID()}`,
          question: input.question,
          context,
          scope: null,
          subject: context.principal,
        },
      );
      if (!result.ok)
        throw new SubagentError(
          result.code,
          "detail" in result ? result.detail : undefined,
          limitFieldsOf(result),
        );
      return {
        text: options.text ? options.text(result.value) : renderValue(result.value),
      };
    },
  });
}
