import {
  runTool,
  type ToolContext,
  type ToolDefinition,
  type ToolFailure,
} from "@tropicalhub/kit-tools";
import { TOOL_RESULT_MAX_CHARS, toolResultText } from "./guard.ts";
import { defaultPricing, estimateTokens, type Pricing } from "./pricing.ts";
import {
  AiProviderError,
  MAYBE_CHARGED,
  type AiErrorCode,
  type AiProvider,
  type CallOptions,
  type ChatMessage,
  type CompletionRequest,
  type CompletionResult,
} from "./types.ts";

// The tool-use loop, written once for every assistant. The model either answers or asks for tools; each ask is validated and
// run by the base, the result goes back as data, and the model is called again, up to a FIXED number of calls and a FIXED
// cost. Every call is paid and none is ever repeated: a failure ends the loop and says how much was (or may have been) spent.

/** Tool asks the base honours in one model turn (the rest are ignored): a model that asks for fifty is misbehaving. */
export const MAX_TOOL_CALLS_PER_STEP = 4;

export interface ToolLoopInput {
  provider: AiProvider;
  request: CompletionRequest;
  /** The tools the model may ask for (already restricted to the assistant's declared ones). */
  tools: readonly ToolDefinition[];
  toolContext: ToolContext;
  /** Most model calls (a plain answer is one). The last call cannot ask for tools: one more ask is `step_limit`. */
  maxSteps: number;
  /** Most the whole loop may cost, in millionths of a dollar: the amount the ledger reserved. */
  budgetMicros: number;
  pricing?: Pricing;
  signal?: AbortSignal | undefined;
  /**
   * Streams the answer (see `CallOptions.onText`). A step that asked for tools, and a loop that fails, take back what they
   * streamed with an empty string.
   */
  onText?: ((text: string) => void) | undefined;
  /** Told about each model call as it finishes (its own tokens and cost), so a log can record calls one by one. */
  onCall?: (call: LoopCall) => void;
  /**
   * Told about what each model call was asked and answered (or how it failed), for a record that keeps the content. The
   * request's `messages` is the loop's own array and keeps growing: copy what you keep before returning.
   */
  onExchange?: (exchange: LoopExchange) => void;
  /** Told about each tool the model asked for, with the input it gave and how the run ended. */
  onToolRun?: (run: LoopToolRun) => void;
}

/** What one model call was asked and what it answered. Exactly one of `completion` and `failure` is set. */
export interface LoopExchange {
  step: number;
  request: CompletionRequest;
  completion?: CompletionResult;
  /** The provider's error code when the call failed. */
  failure?: AiErrorCode;
}

/** One tool the model asked for in a step. */
export interface LoopToolRun {
  step: number;
  callId: string;
  name: string;
  /** What the model gave, parsed and not yet trusted. */
  input: unknown;
  outcome: ToolRun["outcome"];
  output?: unknown;
}

/** One finished model call of the loop. */
export interface LoopCall {
  step: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costMicros: number;
  /** True when the gateway reported no usage and the cost is the reserved estimate. */
  isEstimated: boolean;
}

export interface ToolRun {
  name: string;
  outcome: "ok" | ToolFailure | "unknown";
  output?: unknown;
}

export interface LoopUsage {
  /** Model calls made. */
  steps: number;
  inputTokens: number;
  outputTokens: number;
  /** What the calls cost (a call that may have run counts at its estimate). */
  costMicros: number;
  /** True when some usage was only estimated (the gateway did not report it). */
  isEstimated: boolean;
}

export type ToolLoopResult =
  | ({ ok: true; content: string; model: string; toolRuns: ToolRun[] } & LoopUsage)
  | ({
      ok: false;
      reason: "provider" | "step_limit" | "budget";
      providerCode?: AiErrorCode;
      toolRuns: ToolRun[];
    } & LoopUsage);

/**
 * What the ledger reserves for an answer of up to `maxSteps` calls: each call's prompt may have grown by the tool results, so
 * every later call is estimated with room for `MAX_TOOL_CALLS_PER_STEP` full-size results. One step is the plain estimate.
 */
export function estimateLoopCostMicros(
  model: string,
  promptCharacters: number,
  maxOutputTokens: number,
  maxSteps: number,
  pricing: Pricing = defaultPricing,
): number {
  let total = 0;
  for (let step = 0; step < maxSteps; step++)
    total += pricing.estimateCostMicros(
      model,
      promptCharacters + step * MAX_TOOL_CALLS_PER_STEP * TOOL_RESULT_MAX_CHARS,
      maxOutputTokens,
    );
  return total;
}

const charactersOf = (request: CompletionRequest): number => {
  let total = request.system.length;
  for (const message of request.messages) total += message.content.length;
  return total;
};

/**
 * What a request sends besides its texts: the answer's schema, the tools and what the model asked them for. It is paid like the
 * rest of the prompt.
 */
export const attachedCharactersOf = (request: CompletionRequest): number => {
  let total = JSON.stringify(request.schema).length;
  if (request.tools) total += JSON.stringify(request.tools).length;
  for (const message of request.messages)
    if (message.role !== "tool" && message.toolCalls)
      total += JSON.stringify(message.toolCalls).length;
  return total;
};

export async function runToolLoop(input: ToolLoopInput): Promise<ToolLoopResult> {
  const { provider, tools, toolContext } = input;
  const pricing = input.pricing ?? defaultPricing;
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const messages: ChatMessage[] = [...input.request.messages];
  const toolRuns: ToolRun[] = [];
  const usage: LoopUsage = {
    steps: 0,
    inputTokens: 0,
    outputTokens: 0,
    costMicros: 0,
    isEstimated: false,
  };
  // The prompt size is tracked as it grows instead of being re-summed every step.
  let characters = charactersOf(input.request);
  // Counts in what an unreported call is charged, not in the stop below: callers size `budgetMicros` by the texts.
  let attached = attachedCharactersOf(input.request);
  const { onText } = input;
  let isShowing = false;
  const options: CallOptions = {
    signal: input.signal,
    ...(onText
      ? {
          onText: (text: string) => {
            isShowing = text !== "";
            onText(text);
          },
        }
      : {}),
  };
  const takeBack = () => {
    if (!isShowing) return;
    isShowing = false;
    onText?.("");
  };

  for (let step = 1; step <= input.maxSteps; step++) {
    const request: CompletionRequest = { ...input.request, messages };
    const estimate = pricing.estimateCostMicros(request.model, characters, request.maxOutputTokens);
    if (usage.costMicros + estimate > input.budgetMicros)
      return { ok: false, reason: "budget", toolRuns, ...usage };
    const assumedCost = pricing.estimateCostMicros(
      request.model,
      characters + attached,
      request.maxOutputTokens,
    );

    usage.steps = step;
    let completion;
    try {
      completion = await provider.complete(request, options);
    } catch (error) {
      takeBack();
      const code = error instanceof AiProviderError ? error.code : "unavailable";
      input.onExchange?.({ step, request, failure: code });
      if (MAYBE_CHARGED.includes(code)) {
        usage.costMicros += assumedCost;
        usage.isEstimated = true;
      }
      return { ok: false, reason: "provider", providerCode: code, toolRuns, ...usage };
    }
    const reported = completion.inputTokens !== null && completion.outputTokens !== null;
    const inputTokens = completion.inputTokens ?? estimateTokens(characters + attached);
    const outputTokens = completion.outputTokens ?? request.maxOutputTokens;
    usage.inputTokens += inputTokens;
    usage.outputTokens += outputTokens;
    const callCost =
      completion.costMicros ??
      (reported ? pricing.costMicros(request.model, inputTokens, outputTokens) : assumedCost);
    const isEstimated = completion.costMicros === undefined && !reported;
    usage.costMicros += callCost;
    usage.isEstimated ||= isEstimated;
    input.onCall?.({
      step,
      model: completion.model,
      inputTokens,
      outputTokens,
      costMicros: callCost,
      isEstimated,
    });

    input.onExchange?.({ step, request, completion });
    const asked = completion.toolCalls ?? [];
    if (asked.length === 0)
      return { ok: true, content: completion.content, model: completion.model, toolRuns, ...usage };
    takeBack();
    if (step === input.maxSteps) return { ok: false, reason: "step_limit", toolRuns, ...usage };

    const honoured = asked.slice(0, MAX_TOOL_CALLS_PER_STEP);
    messages.push({
      role: "assistant",
      content: completion.content,
      toolCalls: honoured,
      ...(completion.replay === undefined ? {} : { replay: completion.replay }),
    });
    characters += completion.content.length;
    attached += JSON.stringify(honoured).length;
    for (const call of honoured) {
      const tool = byName.get(call.name);
      let content: string;
      if (!tool) {
        toolRuns.push({ name: call.name, outcome: "unknown" });
        input.onToolRun?.({
          step,
          callId: call.id,
          name: call.name,
          input: call.input,
          outcome: "unknown",
        });
        content = toolResultText(call.name, { error: "failed" });
      } else {
        const outcome = await runTool(tool, call.input, toolContext);
        const run: ToolRun = outcome.ok
          ? { name: tool.name, outcome: "ok", output: outcome.output }
          : { name: tool.name, outcome: outcome.reason };
        toolRuns.push(run);
        input.onToolRun?.({ step, callId: call.id, input: call.input, ...run });
        content = toolResultText(
          tool.name,
          outcome.ok ? { result: outcome.output } : { error: outcome.reason },
        );
        if (content.length > TOOL_RESULT_MAX_CHARS)
          content = toolResultText(tool.name, { error: "bad_output" });
      }
      messages.push({ role: "tool", toolCallId: call.id, toolName: call.name, content });
      characters += content.length;
    }
  }
  return { ok: false, reason: "step_limit", toolRuns, ...usage };
}
