import { describe, expect, test } from "bun:test";
import { defineTool } from "@tropicalhub/kit-tools";
import { askForTools, createFakeProvider } from "./fake.ts";
import {
  MAX_TOOL_CALLS_PER_STEP,
  estimateLoopCostMicros,
  type LoopCall,
  runToolLoop,
} from "./loop.ts";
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
const base = {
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
    expect(estimateLoopCostMicros("vendor/priced", 1_000, 100, 3)).toBeGreaterThan(
      estimateLoopCostMicros("vendor/priced", 1_000, 100, 1) * 3,
    );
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
