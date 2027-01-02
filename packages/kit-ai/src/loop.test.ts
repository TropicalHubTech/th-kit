import { describe, expect, test } from "bun:test";
import { defineTool, ToolRefusal } from "@tropicalhub/kit-tools";
import { askForTools, createFakeProvider } from "./fake.ts";
import {
  MAX_TOOL_CALLS_PER_STEP,
  ToolApprovalError,
  estimateLoopCostMicros,
  type LoopCall,
  runToolLoop,
} from "./loop.ts";
import { createPricing, FALLBACK_PRICE } from "./pricing.ts";
import { AiProviderError, type AiProvider, type CompletionRequest } from "./types.ts";

const lookup = defineTool<{ id: number }, { name: string }>({
  name: "lookup_item",
  description: "Finds an item.",
  access: "public",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: { id: { type: "integer" } },
  },
  outputSchema: { type: "object", required: ["name"], properties: { name: { type: "string" } } },
  execute: async ({ id }) => ({ name: `item-${id}` }),
});
const request: CompletionRequest = {
  model: "vendor/priced",
  system: "rules",
  messages: [{ role: "user", content: "question" }],
  schemaName: "answer",
  schema: { type: "object", properties: { reply: { type: "string" } } },
  maxOutputTokens: 100,
  temperature: 0,
};
// The model of these tests is made up: it is charged the conservative price.
const pricing = createPricing({ fallback: FALLBACK_PRICE });
const base = {
  pricing,
  request,
  tools: [lookup],
  toolContext: { principal: null },
  maxSteps: 3,
  budgetMicros: 10_000_000,
};

describe("tool loop", () => {
  test("a plain answer is one call", async () => {
    const provider = createFakeProvider();
    const result = await runToolLoop({ ...base, provider });
    expect(result).toMatchObject({ ok: true, steps: 1 });
  });

  test("runs the asked tool, hands the result back as delimited data and answers", async () => {
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "lookup_item", input: { id: 7 } }), { reply: "done" });
    const result = await runToolLoop({ ...base, provider });
    expect(result).toMatchObject({
      ok: true,
      steps: 2,
      toolRuns: [{ name: "lookup_item", outcome: "ok", output: { name: "item-7" } }],
    });
    const toolMessage = provider.calls[1]?.messages.at(-1);
    expect(toolMessage?.role).toBe("tool");
    expect(toolMessage?.content).toContain('<tool_result name="lookup_item">');
    expect(toolMessage?.content).toContain("item-7");
  });

  test("bad input, an unknown tool and a hostile result are told to the model as failures, never executed", async () => {
    const provider = createFakeProvider();
    provider.script(
      askForTools({ name: "lookup_item", input: { id: "x" } }, { name: "drop_tables", input: {} }),
      { reply: "done" },
    );
    const result = await runToolLoop({ ...base, provider });
    expect(result).toMatchObject({ ok: true });
    if (result.ok)
      expect(result.toolRuns.map((run) => run.outcome)).toEqual(["bad_input", "unknown"]);
  });

  test("a tool that refuses on purpose tells the model why", async () => {
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "lookup_item", input: { id: 7 } }), { reply: "done" });
    const result = await runToolLoop({
      ...base,
      provider,
      tools: [
        {
          ...lookup,
          execute: async () => {
            throw new ToolRefusal("This item does not exist.");
          },
        },
      ],
    });
    expect(result).toMatchObject({ toolRuns: [{ name: "lookup_item", outcome: "refused" }] });
    expect(provider.calls[1]?.messages.at(-1)?.content).toContain(
      '{"error":"refused","message":"This item does not exist."}',
    );
  });

  test("honours at most the per-step cap of tool asks", async () => {
    const provider = createFakeProvider();
    const asks = Array.from({ length: 9 }, () => ({ name: "lookup_item", input: { id: 1 } }));
    provider.script(askForTools(...asks), { reply: "done" });
    const result = await runToolLoop({ ...base, provider });
    expect(result.toolRuns).toHaveLength(MAX_TOOL_CALLS_PER_STEP);
  });

  test("the last call cannot ask for tools: one more ask is step_limit", async () => {
    const provider = createFakeProvider();
    provider.script(
      askForTools({ name: "lookup_item", input: { id: 1 } }),
      askForTools({ name: "lookup_item", input: { id: 1 } }),
    );
    expect(await runToolLoop({ ...base, provider, maxSteps: 2 })).toMatchObject({
      ok: false,
      reason: "step_limit",
      steps: 2,
    });
  });

  test("a call whose provider metered its cost is charged that, not the price of its model", async () => {
    const fake = createFakeProvider({ inputTokens: 100, outputTokens: 10 });
    // As a call that ran a second model inside: its tokens are not all priced at the model asked for.
    const provider: AiProvider = {
      defaultModel: fake.defaultModel,
      complete: async (asked) => ({ ...(await fake.complete(asked)), costMicros: 7 }),
    };
    const calls: LoopCall[] = [];
    const result = await runToolLoop({ ...base, provider, onCall: (call) => calls.push(call) });
    expect(result).toMatchObject({ ok: true, costMicros: 7, isEstimated: false });
    expect(calls.map((call) => call.costMicros)).toEqual([7]);
  });

  test("the exchange of each call and the input of each tool run are told as they happen, so a log can keep the content", async () => {
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "lookup_item", input: { id: 7 } }), { reply: "done" });
    const exchanges: { step: number; messages: number; content: string; failure?: string }[] = [];
    const runs: { step: number; name: string; input: unknown; outcome: unknown }[] = [];
    await runToolLoop({
      ...base,
      provider,
      onExchange: (exchange) =>
        exchanges.push({
          step: exchange.step,
          messages: exchange.request.messages.length,
          content: exchange.completion?.content ?? "",
          ...(exchange.failure ? { failure: exchange.failure } : {}),
        }),
      onToolRun: (run) =>
        runs.push({ step: run.step, name: run.name, input: run.input, outcome: run.outcome }),
    });
    expect(exchanges.map((entry) => [entry.step, entry.messages])).toEqual([
      [1, 1],
      [2, 3],
    ]);
    expect(exchanges[1]?.content).toContain("done");
    expect(runs).toEqual([{ step: 1, name: "lookup_item", input: { id: 7 }, outcome: "ok" }]);
  });

  test("a provider that fails is told as a failed exchange with its code", async () => {
    const provider: AiProvider = {
      defaultModel: "vendor/priced",
      complete: async () => {
        throw new AiProviderError("timeout", "slow");
      },
    };
    const failures: (string | undefined)[] = [];
    await runToolLoop({
      ...base,
      provider,
      onExchange: (exchange) => failures.push(exchange.failure),
    });
    expect(failures).toEqual(["timeout"]);
  });

  test("stops before the call that would pass the budget", async () => {
    const provider = createFakeProvider();
    expect(await runToolLoop({ ...base, provider, budgetMicros: 1 })).toMatchObject({
      ok: false,
      reason: "budget",
      steps: 0,
    });
    expect(provider.calls).toHaveLength(0);
  });

  test("a failure is never retried; only a maybe-charged one counts its cost", async () => {
    const provider = createFakeProvider();
    provider.script(new AiProviderError("unavailable"));
    const refused = await runToolLoop({ ...base, provider });
    expect(refused).toMatchObject({
      ok: false,
      reason: "provider",
      providerCode: "unavailable",
      costMicros: 0,
    });
    expect(provider.calls).toHaveLength(1);
    provider.script(new AiProviderError("timeout"));
    const timedOut = await runToolLoop({ ...base, provider });
    expect(timedOut).toMatchObject({ ok: false, providerCode: "timeout", isEstimated: true });
    expect(timedOut.costMicros).toBeGreaterThan(0);
  });

  test("the reservation grows with the steps so tool results fit", () => {
    expect(estimateLoopCostMicros("vendor/priced", 1_000, 100, 3, pricing)).toBeGreaterThan(
      estimateLoopCostMicros("vendor/priced", 1_000, 100, 1, pricing) * 3,
    );
  });
});

describe("the caps of a run", () => {
  const ask = askForTools(
    { name: "lookup_item", input: { id: 1 } },
    { name: "lookup_item", input: { id: 2 } },
  );

  test("no tool runs past the cap on tool calls", async () => {
    const provider = createFakeProvider();
    provider.script(ask, { reply: "done" });
    const result = await runToolLoop({ ...base, provider, maxToolCalls: 1 });
    expect(result).toMatchObject({ ok: false, reason: "step_limit" });
    expect(result.toolRuns).toHaveLength(1);
  });

  test("once the tokens are spent no tool runs and the model is not asked again", async () => {
    const provider = createFakeProvider();
    provider.script(ask, { reply: "done" });
    const result = await runToolLoop({ ...base, provider, maxTokens: 1 });
    expect(result).toMatchObject({ ok: false, reason: "budget", toolRuns: [] });
    expect(provider.calls).toHaveLength(1);
  });
});

describe("what a tool is given and gives back", () => {
  const long = { ...lookup, execute: async () => ({ name: "x".repeat(6_000) }) };
  const ask = askForTools({ name: "lookup_item", input: { id: 1 } });

  test("a result over the limit is bad_output to the model and to the record", async () => {
    const provider = createFakeProvider();
    provider.script(ask, { reply: "done" });
    const seen: string[] = [];
    const result = await runToolLoop({
      ...base,
      provider,
      tools: [long],
      onToolRun: ({ outcome }) => seen.push(outcome),
    });
    expect(result.toolRuns).toEqual([{ name: "lookup_item", outcome: "bad_output" }]);
    expect(seen).toEqual(["bad_output"]);
    expect(provider.calls[1]?.messages.at(-1)?.content.length).toBeLessThan(6_000);
  });

  test("the limit of a result can be raised", async () => {
    const provider = createFakeProvider();
    provider.script(ask, { reply: "done" });
    const result = await runToolLoop({
      ...base,
      provider,
      tools: [long],
      maxToolResultChars: 10_000,
    });
    expect(result.toolRuns).toMatchObject([{ outcome: "ok" }]);
    expect(provider.calls[1]?.messages.at(-1)?.content.length).toBeGreaterThan(6_000);
  });

  test("the tool is given the caller's signal", async () => {
    const provider = createFakeProvider();
    provider.script(ask, { reply: "done" });
    const controller = new AbortController();
    let given: AbortSignal | undefined;
    await runToolLoop({
      ...base,
      provider,
      signal: controller.signal,
      tools: [
        {
          ...lookup,
          execute: async (_input, _context, execution) => {
            given = execution?.signal;
            return { name: "x" };
          },
        },
      ],
    });
    expect(given).toBe(controller.signal);
  });

  test("no tool starts once the caller has given up", async () => {
    const provider = createFakeProvider();
    provider.script(ask, { reply: "done" });
    const controller = new AbortController();
    let started = false;
    const result = await runToolLoop({
      ...base,
      provider,
      signal: controller.signal,
      onToolStart: () => controller.abort(),
      tools: [
        {
          ...lookup,
          execute: async () => {
            started = true;
            return { name: "x" };
          },
        },
      ],
    });
    expect(started).toBe(false);
    expect(result.toolRuns).toEqual([{ name: "lookup_item", outcome: "failed" }]);
  });
});

describe("tool approval", () => {
  const setup = () => {
    const seen: unknown[] = [];
    const refund = defineTool<{ amount: number }, { refunded: number }>({
      name: "issue_refund",
      title: "Issue a refund",
      description: "Refunds an order.",
      access: "public",
      approve: true,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["amount"],
        properties: { amount: { type: "integer", minimum: 1 } },
      },
      outputSchema: {
        type: "object",
        required: ["refunded"],
        properties: { refunded: { type: "integer" } },
      },
      execute: async ({ amount }) => {
        seen.push(amount);
        return { refunded: amount };
      },
    });
    return { seen, refund, tools: [lookup, refund] };
  };

  test("pauses before running any tool of the step, and resumes with an approval without repeating the paid call", async () => {
    const { seen, tools } = setup();
    const provider = createFakeProvider();
    provider.script(
      askForTools(
        { name: "lookup_item", input: { id: 7 } },
        { name: "issue_refund", input: { amount: 12 } },
      ),
      { reply: "done" },
    );
    const paused = await runToolLoop({ ...base, tools, provider });
    expect(paused).toMatchObject({
      ok: false,
      reason: "approval_required",
      steps: 1,
      pendingApprovals: [
        {
          tool: "issue_refund",
          title: "Issue a refund",
          description: "Refunds an order.",
          input: { amount: 12 },
        },
      ],
    });
    expect(seen).toEqual([]);
    expect(provider.calls).toHaveLength(1);
    if (paused.ok || paused.reason !== "approval_required") throw new Error("expected pause");
    const resumed = await runToolLoop({
      ...base,
      tools,
      provider,
      resume: JSON.parse(JSON.stringify(paused.resume)),
      approvals: [
        { callId: paused.pendingApprovals[0]!.callId, decision: "approve", decidedBy: "ana" },
      ],
    });
    expect(resumed).toMatchObject({
      ok: true,
      content: '{"reply":"done"}',
      steps: 2,
      toolRuns: [
        { name: "lookup_item", outcome: "ok", output: { name: "item-7" } },
        { name: "issue_refund", outcome: "ok", output: { refunded: 12 } },
      ],
    });
    expect(seen).toEqual([12]);
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "tool",
    ]);
  });

  test("an edit replaces the input after schema validation, and a deny runs nothing and tells the model", async () => {
    const { seen, tools } = setup();
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "issue_refund", input: { amount: 12 } }), {
      reply: "done",
    });
    const paused = await runToolLoop({ ...base, tools, provider });
    if (paused.ok || paused.reason !== "approval_required") throw new Error("expected pause");
    const edited = await runToolLoop({
      ...base,
      tools,
      provider,
      resume: paused.resume,
      approvals: [
        {
          callId: paused.pendingApprovals[0]!.callId,
          decision: "edit",
          input: { amount: 5 },
          decidedBy: "ana",
        },
      ],
    });
    expect(edited).toMatchObject({
      ok: true,
      toolRuns: [{ name: "issue_refund", outcome: "ok", output: { refunded: 5 } }],
    });
    expect(seen).toEqual([5]);

    const deniedProvider = createFakeProvider();
    deniedProvider.script(askForTools({ name: "issue_refund", input: { amount: 12 } }), {
      reply: "no refund",
    });
    const pausedAgain = await runToolLoop({ ...base, tools, provider: deniedProvider });
    if (pausedAgain.ok || pausedAgain.reason !== "approval_required")
      throw new Error("expected pause");
    const denied = await runToolLoop({
      ...base,
      tools,
      provider: deniedProvider,
      resume: pausedAgain.resume,
      approvals: [
        {
          callId: pausedAgain.pendingApprovals[0]!.callId,
          decision: "deny",
          decidedBy: "ana",
          comment: "wrong order",
        },
      ],
    });
    expect(denied).toMatchObject({
      ok: true,
      toolRuns: [{ name: "issue_refund", outcome: "denied" }],
    });
    expect(seen).toEqual([5]);
    expect(deniedProvider.calls[1]?.messages.at(-1)?.content).toContain('"error":"denied"');
  });

  test("a predicate asks only for the calls it selects, and a bad edit fails as bad_input without running it", async () => {
    const seen: number[] = [];
    const gated = defineTool<{ amount: number }, { refunded: number }>({
      ...setup().refund,
      name: "gated_refund",
      approve: ({ amount }) => amount >= 100,
      execute: async ({ amount }) => {
        seen.push(amount);
        return { refunded: amount };
      },
    });
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "gated_refund", input: { amount: 10 } }), {
      reply: "done",
    });
    expect(await runToolLoop({ ...base, tools: [gated], provider })).toMatchObject({
      ok: true,
      toolRuns: [{ outcome: "ok", output: { refunded: 10 } }],
    });
    expect(seen).toEqual([10]);

    provider.script(askForTools({ name: "gated_refund", input: { amount: 200 } }), {
      reply: "done",
    });
    const paused = await runToolLoop({ ...base, tools: [gated], provider });
    if (paused.ok || paused.reason !== "approval_required") throw new Error("expected pause");
    const badEdit = await runToolLoop({
      ...base,
      tools: [gated],
      provider,
      resume: paused.resume,
      approvals: [
        {
          callId: paused.pendingApprovals[0]!.callId,
          decision: "edit",
          input: { amount: 0 },
          decidedBy: "ana",
        },
      ],
    });
    expect(badEdit).toMatchObject({
      ok: true,
      toolRuns: [{ name: "gated_refund", outcome: "bad_input" }],
    });
    expect(seen).toEqual([10]);

    provider.script(askForTools({ name: "gated_refund", input: { amount: 0 } }), { reply: "done" });
    expect(await runToolLoop({ ...base, tools: [gated], provider })).toMatchObject({
      ok: true,
      toolRuns: [{ name: "gated_refund", outcome: "bad_input" }],
    });
    expect(seen).toEqual([10]);
  });

  test("a pending call whose declaration now asks for approval is refused instead of running", async () => {
    const { seen, tools } = setup();
    const provider = createFakeProvider();
    provider.script(
      askForTools(
        { name: "lookup_item", input: { id: 7 } },
        { name: "issue_refund", input: { amount: 12 } },
      ),
      { reply: "done" },
    );
    const paused = await runToolLoop({ ...base, tools, provider });
    if (paused.ok || paused.reason !== "approval_required") throw new Error("expected pause");
    const changed = [
      { ...lookup, approve: true },
      tools.find((tool) => tool.name === "issue_refund")!,
    ];
    await expect(
      runToolLoop({
        ...base,
        tools: changed,
        provider,
        resume: paused.resume,
        approvals: [
          { callId: paused.pendingApprovals[0]!.callId, decision: "approve", decidedBy: "ana" },
        ],
      }),
    ).rejects.toThrow("now requires approval");
    expect(seen).toEqual([]);
  });

  test("a second approval in the next step pauses again, and incomplete or unknown decisions are refused", async () => {
    const { seen, refund } = setup();
    const provider = createFakeProvider();
    provider.script(
      askForTools({ name: "issue_refund", input: { amount: 1 } }),
      askForTools({ name: "issue_refund", input: { amount: 2 } }),
      { reply: "done" },
    );
    const first = await runToolLoop({ ...base, tools: [refund], provider, maxSteps: 4 });
    if (first.ok || first.reason !== "approval_required") throw new Error("expected pause");
    await expect(
      runToolLoop({ ...base, tools: [refund], provider, resume: first.resume, approvals: [] }),
    ).rejects.toBeInstanceOf(ToolApprovalError);
    await expect(
      runToolLoop({
        ...base,
        tools: [refund],
        provider,
        resume: first.resume,
        approvals: [{ callId: "nope", decision: "approve", decidedBy: "ana" }],
      }),
    ).rejects.toThrow('no pending approval matches call "nope"');
    await expect(
      runToolLoop({
        ...base,
        tools: [refund],
        provider,
        resume: first.resume,
        approvals: [
          { callId: first.pendingApprovals[0]!.callId, decision: "approve", decidedBy: " " },
        ],
      }),
    ).rejects.toThrow("needs decidedBy");
    const second = await runToolLoop({
      ...base,
      tools: [refund],
      provider,
      maxSteps: 4,
      resume: first.resume,
      approvals: [
        { callId: first.pendingApprovals[0]!.callId, decision: "approve", decidedBy: "ana" },
      ],
    });
    if (second.ok || second.reason !== "approval_required") throw new Error("expected pause");
    expect(second.steps).toBe(2);
    expect(seen).toEqual([1]);
    const last = await runToolLoop({
      ...base,
      tools: [refund],
      provider,
      maxSteps: 4,
      resume: second.resume,
      approvals: [
        { callId: second.pendingApprovals[0]!.callId, decision: "approve", decidedBy: "ana" },
      ],
    });
    expect(last).toMatchObject({
      ok: true,
      steps: 3,
      toolRuns: [
        { name: "issue_refund", outcome: "ok", output: { refunded: 1 } },
        { name: "issue_refund", outcome: "ok", output: { refunded: 2 } },
      ],
    });
    expect(seen).toEqual([1, 2]);
    expect(provider.calls).toHaveLength(3);
  });
});

describe("tool loop per-call report", () => {
  test("onCall is told about every model call, with its own tokens and cost", async () => {
    const provider = createFakeProvider({ inputTokens: 100, outputTokens: 10 });
    provider.script(askForTools({ name: "lookup_item", input: { id: 1 } }), { reply: "done" });
    const calls: { step: number; inputTokens: number; outputTokens: number; costMicros: number }[] =
      [];
    const result = await runToolLoop({
      ...base,
      provider,
      onCall: (call) => calls.push(call),
    });
    expect(result.ok).toBe(true);
    expect(calls.map((call) => call.step)).toEqual([1, 2]);
    expect(calls.every((call) => call.inputTokens === 100 && call.outputTokens === 10)).toBe(true);
    if (result.ok)
      expect(calls.reduce((sum, call) => sum + call.costMicros, 0)).toBe(result.costMicros);
  });
});
