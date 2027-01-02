import {
  isValid,
  needsApproval,
  runTool,
  type ToolRunResult,
  type ToolContext,
  type ToolDefinition,
  type ToolFailure,
} from "@tropicalhub/kit-tools";
import { TOOL_RESULT_MAX_CHARS, toolResultText } from "./guard.ts";
import { limitFieldsOf, type LimitFields } from "./limit.ts";
import {
  defaultPricing,
  estimateTokens,
  pricingFor,
  UnknownPriceError,
  type Pricing,
} from "./pricing.ts";
import {
  AiProviderError,
  MAYBE_CHARGED,
  ToolLimitError,
  type AiErrorCode,
  type AiProvider,
  type CallOptions,
  type ChatMessage,
  type CompletionRequest,
  type CompletionResult,
  type ToolCall,
  type ToolHost,
} from "./types.ts";

// The tool-use loop, written once for every assistant. The model either answers or asks for tools; each ask is validated and
// run by the base, the result goes back as data, and the model is called again, up to a FIXED number of calls and a FIXED
// cost. Every call is paid and none is ever repeated: a failure ends the loop and says how much was (or may have been) spent.
// A tool that declares `approve` pauses the loop before any tool of that step runs, and resumes with decisions later. A provider
// that holds the loop itself (a subscription) is given a `ToolHost` instead, which checks and runs each tool the same way.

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
  /** Most tools run; one more ask is `step_limit`. Default `(maxSteps - 1) * MAX_TOOL_CALLS_PER_STEP`. */
  maxToolCalls?: number | undefined;
  /** Once input and output tokens reach this, no more tools run and no more calls are made (`budget`). Default none. */
  maxTokens?: number | undefined;
  /**
   * Characters of the longest tool result the model is given, its wrapper included; a longer one is `bad_output`. Default
   * `TOOL_RESULT_MAX_CHARS`. Give the same number to `estimateLoopCostMicros` when you reserve.
   */
  maxToolResultChars?: number | undefined;
  /** Most the whole loop may cost, in millionths of a dollar: the amount the ledger reserved. */
  budgetMicros: number;
  pricing?: Pricing;
  signal?: AbortSignal | undefined;
  /**
   * Streams the answer (see `CallOptions.onText`). A step that asked for tools, and a loop that fails, take back what it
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
  /** Told about each tool as it starts, to show progress; `onToolRun` says how it ended. It must not throw. */
  onToolStart?: (start: LoopToolStart) => void;
  /** Told about each tool the model asked for, with the input it gave and how the run ended. */
  onToolRun?: (run: LoopToolRun) => void;
  /** Decisions for the pending approvals of `resume`. Every approval-gated call needs one. */
  approvals?: readonly ToolApprovalDecision[];
  /** Continue a loop that stopped with `approval_required`. */
  resume?: ToolLoopResumeState;
  /** Hooks around each model call and each tool call, in order. */
  middleware?: readonly import("./middleware.ts").AiMiddleware[];
}

/** What one model call was asked and what it answered. Exactly one of `completion` and `failure` is set. */
export interface LoopExchange {
  step: number;
  request: CompletionRequest;
  completion?: CompletionResult;
  /** The provider's error code when the call failed. */
  failure?: AiErrorCode;
}

/** A tool about to run: one the model may use, past the hooks, its input still to be checked. */
export interface LoopToolStart {
  step: number;
  callId: string;
  name: string;
  input: unknown;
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

export type ToolRunOutcome = ToolFailure | "unknown" | "denied";

export interface ToolRun {
  name: string;
  outcome: "ok" | ToolRunOutcome;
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

/** A tool call waiting for a person: what to show and what to approve. */
export interface PendingToolApproval {
  callId: string;
  tool: string;
  title?: string;
  description: string;
  input: unknown;
}

/** A person's decision on one pending tool call. `decidedBy` is recorded so the app knows who answered. */
export type ToolApprovalDecision =
  | {
      callId: string;
      decision: "approve" | "deny";
      decidedBy: string;
      comment?: string;
    }
  | {
      callId: string;
      decision: "edit";
      /** Replacement input, checked by the tool schema like any other call. */
      input: unknown;
      decidedBy: string;
      comment?: string;
    };

export interface PendingToolCall {
  call: ToolCall;
  requiresApproval: boolean;
}

/** What the loop needs to resume after `approval_required`. JSON-serializable; store it and hand it back with decisions. */
export interface ToolLoopResumeState {
  messages: ChatMessage[];
  /** Step of the model call that asked the pending tools. The next model call is `step + 1`. */
  step: number;
  usage: LoopUsage;
  toolRuns: ToolRun[];
  pending: { step: number; calls: PendingToolCall[] };
}

/** A decision that cannot be matched to the pending approvals. The caller fix is in the message. */
export class ToolApprovalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolApprovalError";
  }
}

export type ToolLoopResult =
  | ({ ok: true; content: string; model: string; toolRuns: ToolRun[] } & LoopUsage)
  | ({
      ok: false;
      reason: "provider" | "step_limit" | "budget";
      providerCode?: AiErrorCode;
      toolRuns: ToolRun[];
    } & LimitFields &
      LoopUsage)
  | ({
      ok: false;
      reason: "approval_required";
      pendingApprovals: PendingToolApproval[];
      resume: ToolLoopResumeState;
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
  maxToolResultChars: number = TOOL_RESULT_MAX_CHARS,
): number {
  let total = 0;
  for (let step = 0; step < maxSteps; step++)
    total += pricing.estimateCostMicros(
      model,
      promptCharacters + step * MAX_TOOL_CALLS_PER_STEP * maxToolResultChars,
      maxOutputTokens,
    );
  return total;
}

/**
 * What the ledger reserves to continue a paused loop: the pending tool results are already in the next request, and each
 * later step has room for one more batch of tool results.
 */
export function estimateResumedLoopCostMicros(
  model: string,
  promptCharacters: number,
  maxOutputTokens: number,
  remainingSteps: number,
  pricing: Pricing = defaultPricing,
  maxToolResultChars: number = TOOL_RESULT_MAX_CHARS,
): number {
  return estimateLoopCostMicros(
    model,
    promptCharacters + MAX_TOOL_CALLS_PER_STEP * maxToolResultChars,
    maxOutputTokens,
    remainingSteps,
    pricing,
    maxToolResultChars,
  );
}

/** A run nobody waits for any more counts as failed, whatever the tool does later. */
const abandoned = (signal: AbortSignal) =>
  new Promise<ToolRunResult>((resolve) => {
    const giveUp = () => resolve({ ok: false, reason: "failed" });
    if (signal.aborted) giveUp();
    else signal.addEventListener("abort", giveUp, { once: true });
  });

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

/** Decisions checked against the pending calls: every approval-gated call has one, and no decision names another call. */
export function checkApprovalDecisions(
  pending: { step: number; calls: readonly PendingToolCall[] },
  decisions: readonly ToolApprovalDecision[],
): Map<string, ToolApprovalDecision> {
  if (!Array.isArray(decisions))
    throw new ToolApprovalError("approvals must be a list of tool approval decisions");
  const wanted = new Set(
    pending.calls.filter((entry) => entry.requiresApproval).map((entry) => entry.call.id),
  );
  const byId = new Map<string, ToolApprovalDecision>();
  for (const raw of decisions) {
    if (raw === null || typeof raw !== "object")
      throw new ToolApprovalError("every tool approval decision needs a callId");
    const decision = raw as ToolApprovalDecision;
    const callId = (decision as { callId?: unknown }).callId;
    if (typeof callId !== "string" || callId.trim() === "")
      throw new ToolApprovalError("every tool approval decision needs a callId");
    if (typeof decision.decidedBy !== "string" || decision.decidedBy.trim() === "")
      throw new ToolApprovalError(`the decision for call "${callId}" needs decidedBy`);
    if (!wanted.has(callId))
      throw new ToolApprovalError(`no pending approval matches call "${callId}"`);
    if (byId.has(callId)) throw new ToolApprovalError(`call "${callId}" was decided twice`);
    if (decision.decision === "edit" && !("input" in decision))
      throw new ToolApprovalError(`the edit decision for call "${callId}" needs input`);
    if (
      decision.decision !== "approve" &&
      decision.decision !== "edit" &&
      decision.decision !== "deny"
    )
      throw new ToolApprovalError(
        `the decision for call "${callId}" must be approve, edit or deny`,
      );
    byId.set(callId, decision);
  }
  for (const entry of pending.calls)
    if (entry.requiresApproval && !byId.has(entry.call.id))
      throw new ToolApprovalError(`the decision for call "${entry.call.id}" is missing`);
  return byId;
}

async function approvalRequired(
  tool: ToolDefinition | undefined,
  input: unknown,
  context: ToolContext,
): Promise<boolean> {
  if (!tool || tool.approve === undefined || tool.approve === false) return false;
  // An unauthorized or malformed call fails in runTool; asking a person about it would be noise.
  if (tool.access === "authenticated" && context.principal === null) return false;
  if (!isValid(tool.inputSchema, input)) return false;
  return needsApproval(tool, input, context);
}

export async function runToolLoop(input: ToolLoopInput): Promise<ToolLoopResult> {
  const { provider, tools, toolContext } = input;
  const pricing = pricingFor(provider, input.pricing);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const messages: ChatMessage[] = input.resume
    ? structuredClone(input.resume.messages)
    : [...input.request.messages];
  const toolRuns: ToolRun[] = input.resume ? [...input.resume.toolRuns] : [];
  const usage: LoopUsage = input.resume
    ? { ...input.resume.usage }
    : { steps: 0, inputTokens: 0, outputTokens: 0, costMicros: 0, isEstimated: false };
  // The prompt size is tracked as it grows instead of being re-summed every step.
  let characters = charactersOf({ ...input.request, messages });
  // Counts in what an unreported call is charged, not in the stop below: callers size `budgetMicros` by the texts.
  let attached = attachedCharactersOf({ ...input.request, messages });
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
  const maxResultChars = input.maxToolResultChars ?? TOOL_RESULT_MAX_CHARS;
  const resultOf = async (
    call: ToolCall,
    step: number,
    action: { kind: "normal" } | { kind: "denied" } | { kind: "edited"; input: unknown },
    /** Of a provider that runs the loop (`ToolHost.run`). */
    hosted?: { stop: AbortSignal; abandon: AbortSignal },
  ): Promise<{ content: string; isError: boolean }> => {
    const tool = byName.get(call.name);
    let content: string;
    let isError = true;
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
    } else if (action.kind === "denied") {
      toolRuns.push({ name: tool.name, outcome: "denied" });
      input.onToolRun?.({
        step,
        callId: call.id,
        name: tool.name,
        input: call.input,
        outcome: "denied",
      });
      content = toolResultText(tool.name, { error: "denied" });
    } else {
      let actualInput = action.kind === "edited" ? action.input : call.input;
      let blocked = false;
      for (const middleware of input.middleware ?? []) {
        if (!middleware.beforeTool) continue;
        try {
          const changed = await middleware.beforeTool({
            step,
            call,
            tool,
            input: actualInput,
            context: toolContext,
          });
          if (changed?.block !== undefined) {
            blocked = true;
            break;
          }
          if (changed?.input !== undefined) actualInput = changed.input;
        } catch {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        toolRuns.push({ name: tool.name, outcome: "denied" });
        input.onToolRun?.({
          step,
          callId: call.id,
          name: tool.name,
          input: actualInput,
          outcome: "denied",
        });
        content = toolResultText(tool.name, { error: "denied" });
      } else {
        const stop = hosted?.stop ?? input.signal;
        if (!stop?.aborted)
          try {
            input.onToolStart?.({ step, callId: call.id, name: tool.name, input: actualInput });
          } catch {
            // A broken observer never changes the answer.
          }
        // A slow `beforeTool`, or `onToolStart` itself, may have outlived the run: nothing starts then.
        let outcome: ToolRunResult = { ok: false, reason: "failed" };
        if (!stop?.aborted) {
          const executed = runTool(tool, actualInput, toolContext, { signal: stop });
          outcome = await (hosted ? Promise.race([executed, abandoned(hosted.abandon)]) : executed);
        }
        const textOf = (result: ToolRunResult) =>
          toolResultText(
            tool.name,
            result.ok
              ? { result: result.output }
              : { error: result.reason, ...(result.message ? { message: result.message } : {}) },
          );
        content = textOf(outcome);
        // Refused for its size before anyone is told how the run went.
        if (content.length > maxResultChars) {
          outcome = { ok: false, reason: "bad_output" };
          content = textOf(outcome);
        }
        isError = !outcome.ok;
        const run: ToolRun = outcome.ok
          ? { name: tool.name, outcome: "ok", output: outcome.output }
          : { name: tool.name, outcome: outcome.reason };
        toolRuns.push(run);
        input.onToolRun?.({ step, callId: call.id, input: actualInput, ...run });
        for (const middleware of input.middleware ?? []) {
          if (!middleware.afterTool) continue;
          try {
            await middleware.afterTool({
              step,
              call,
              tool,
              input: actualInput,
              context: toolContext,
              run,
            });
          } catch {
            // A broken observer never changes the answer.
          }
        }
      }
    }
    return { content, isError };
  };
  const appendMessage = async (...asked: Parameters<typeof resultOf>): Promise<void> => {
    const [call] = asked;
    const { content } = await resultOf(...asked);
    messages.push({ role: "tool", toolCallId: call.id, toolName: call.name, content });
    characters += content.length;
  };
  const maxToolCalls = input.maxToolCalls ?? (input.maxSteps - 1) * MAX_TOOL_CALLS_PER_STEP;
  const tokensLeft = () =>
    input.maxTokens === undefined
      ? undefined
      : input.maxTokens - usage.inputTokens - usage.outputTokens;
  // A provider that runs the loop itself cannot pause, and makes its model calls out of reach of `beforeModel`: with a tool that
  // may wait for a person, or such a middleware, it is given no host, and refuses.
  const canBeHosted =
    tools.length > 0 &&
    tools.every((tool) => tool.approve === undefined || tool.approve === false) &&
    !input.middleware?.some((middleware) => middleware.beforeModel);
  const hostFrom = (step: number): ToolHost => ({
    maxSteps: input.maxSteps - step + 1,
    maxToolCalls: maxToolCalls - toolRuns.length,
    maxToolCallsPerStep: MAX_TOOL_CALLS_PER_STEP,
    maxToolResultChars: maxResultChars,
    maxTokens: tokensLeft(),
    async run(call, ownStep, signals) {
      try {
        return await resultOf(call, step + ownStep - 1, { kind: "normal" }, signals);
      } catch {
        return { content: toolResultText(call.name, { error: "failed" }), isError: true };
      }
    },
  });

  let step = 1;
  if (input.resume) {
    const { pending } = input.resume;
    if (pending.step >= input.maxSteps)
      throw new ToolApprovalError(
        `the paused step ${pending.step} has no room left in maxSteps ${input.maxSteps}`,
      );
    // Declarations may have changed between the pause and the resume: a call that now needs approval must not slip through.
    const calls: PendingToolCall[] = [];
    for (const entry of pending.calls) {
      const nowRequires =
        entry.requiresApproval ||
        (await approvalRequired(byName.get(entry.call.name), entry.call.input, toolContext));
      if (nowRequires && !entry.requiresApproval)
        throw new ToolApprovalError(
          `the call "${entry.call.id}" to tool "${entry.call.name}" now requires approval; start the request again`,
        );
      calls.push({ ...entry, requiresApproval: entry.requiresApproval });
    }
    const decisions = checkApprovalDecisions({ step: pending.step, calls }, input.approvals ?? []);
    for (const entry of pending.calls) {
      if (!entry.requiresApproval) {
        await appendMessage(entry.call, pending.step, { kind: "normal" });
        continue;
      }
      const decision = decisions.get(entry.call.id);
      if (!decision || decision.decision === "approve")
        await appendMessage(entry.call, pending.step, { kind: "normal" });
      else if (decision.decision === "edit")
        await appendMessage(entry.call, pending.step, { kind: "edited", input: decision.input });
      else await appendMessage(entry.call, pending.step, { kind: "denied" });
    }
    step = pending.step + 1;
  }

  for (; step <= input.maxSteps; step++) {
    let request: CompletionRequest = { ...input.request, messages };
    for (const middleware of input.middleware ?? []) {
      if (!middleware.beforeModel) continue;
      try {
        const changed = await middleware.beforeModel({
          step,
          request,
          ...(input.signal ? { signal: input.signal } : {}),
        });
        if (changed && "block" in changed) {
          takeBack();
          return {
            ok: false,
            reason: "provider",
            providerCode: "refused",
            toolRuns,
            ...usage,
          };
        }
        if (changed) request = changed;
      } catch {
        takeBack();
        return { ok: false, reason: "provider", providerCode: "refused", toolRuns, ...usage };
      }
    }
    characters = charactersOf(request);
    attached = attachedCharactersOf(request);
    let estimate: number;
    let assumedCost: number;
    try {
      if (pricing.load) await pricing.load(request.model);
      estimate = pricing.estimateCostMicros(request.model, characters, request.maxOutputTokens);
      assumedCost = pricing.estimateCostMicros(
        request.model,
        characters + attached,
        request.maxOutputTokens,
      );
    } catch (error) {
      if (!(error instanceof UnknownPriceError)) throw error;
      takeBack();
      return { ok: false, reason: "provider", providerCode: "price_unknown", toolRuns, ...usage };
    }
    if (usage.costMicros + estimate > input.budgetMicros)
      return { ok: false, reason: "budget", toolRuns, ...usage };
    usage.steps = step;
    let completion;
    try {
      completion = await provider.complete(
        request,
        canBeHosted ? { ...options, toolHost: hostFrom(step) } : options,
      );
    } catch (error) {
      takeBack();
      const code = error instanceof AiProviderError ? error.code : "unavailable";
      const spent = error instanceof AiProviderError ? error.spent : undefined;
      const isLimit = error instanceof ToolLimitError;
      input.onExchange?.({ step, request, failure: code });
      if (spent) {
        usage.steps = step - 1 + spent.steps;
        usage.inputTokens += spent.inputTokens;
        usage.outputTokens += spent.outputTokens;
        // A run that was cut off used more than it reported; one stopped at a limit did not.
        usage.costMicros +=
          spent.costMicros ??
          Math.max(
            pricing.costMicros(request.model, spent.inputTokens, spent.outputTokens),
            isLimit || !MAYBE_CHARGED.includes(code) ? 0 : assumedCost,
          );
        usage.isEstimated = true;
      } else if (MAYBE_CHARGED.includes(code) && !isLimit) {
        usage.costMicros += assumedCost;
        usage.isEstimated = true;
      }
      if (error instanceof ToolLimitError)
        return {
          ok: false,
          reason: error.limit === "tokens" ? "budget" : "step_limit",
          toolRuns,
          ...usage,
        };
      return {
        ok: false,
        reason: "provider",
        providerCode: code,
        ...limitFieldsOf(error),
        toolRuns,
        ...usage,
      };
    }
    if (completion.steps !== undefined) usage.steps = step - 1 + completion.steps;
    const reported = completion.inputTokens !== null && completion.outputTokens !== null;
    const inputTokens = completion.inputTokens ?? estimateTokens(characters + attached);
    const outputTokens = completion.outputTokens ?? request.maxOutputTokens;
    usage.inputTokens += inputTokens;
    usage.outputTokens += outputTokens;
    const callCost =
      completion.costMicros ??
      (reported
        ? pricing.costMicros(request.model, inputTokens, outputTokens, completion)
        : assumedCost);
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
    for (const middleware of input.middleware ?? []) {
      if (!middleware.afterModel) continue;
      try {
        await middleware.afterModel({
          step,
          request,
          completion,
          ...(input.signal ? { signal: input.signal } : {}),
        });
      } catch {
        // An observer never breaks or changes the call.
      }
    }
    const asked = completion.toolCalls ?? [];
    if (asked.length === 0)
      return { ok: true, content: completion.content, model: completion.model, toolRuns, ...usage };
    takeBack();
    if (step === input.maxSteps) return { ok: false, reason: "step_limit", toolRuns, ...usage };
    if ((tokensLeft() ?? 1) <= 0) return { ok: false, reason: "budget", toolRuns, ...usage };

    const honoured = asked.slice(0, MAX_TOOL_CALLS_PER_STEP);
    messages.push({
      role: "assistant",
      content: completion.content,
      toolCalls: honoured,
      ...(completion.replay === undefined ? {} : { replay: completion.replay }),
    });
    characters += completion.content.length;
    attached += JSON.stringify(honoured).length;

    const flagged = honoured.map(() => false);
    if (
      honoured.some((call) => {
        const approval = byName.get(call.name)?.approve;
        return approval !== undefined && approval !== false;
      })
    )
      for (let index = 0; index < honoured.length; index += 1) {
        const call = honoured[index] as ToolCall;
        flagged[index] = await approvalRequired(byName.get(call.name), call.input, toolContext);
      }
    const calls = honoured.map((call, index) => ({
      call,
      requiresApproval: flagged[index] ?? false,
    }));
    if (calls.some((entry) => entry.requiresApproval)) {
      const pendingApprovals = calls
        .filter((entry) => entry.requiresApproval)
        .map(({ call }): PendingToolApproval => {
          const tool = byName.get(call.name) as ToolDefinition;
          return {
            callId: call.id,
            tool: tool.name,
            ...(tool.title === undefined ? {} : { title: tool.title }),
            description: tool.description,
            input: structuredClone(call.input),
          };
        });
      const resume: ToolLoopResumeState = structuredClone({
        messages,
        step,
        usage,
        toolRuns,
        pending: { step, calls },
      });
      return {
        ok: false,
        reason: "approval_required",
        pendingApprovals,
        resume,
        toolRuns,
        ...usage,
      };
    }

    for (const call of honoured) {
      if (toolRuns.length >= maxToolCalls)
        return { ok: false, reason: "step_limit", toolRuns, ...usage };
      await appendMessage(call, step, { kind: "normal" });
    }
  }
  return { ok: false, reason: "step_limit", toolRuns, ...usage };
}
