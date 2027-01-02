import { createPricing, FALLBACK_PRICE } from "./pricing.ts";
import { describe, expect, test } from "bun:test";
import { runTool } from "@tropicalhub/kit-tools";
import {
  AiProviderError,
  createFakeProvider,
  createMemoryLedger,
  defineAssistant,
  provisionAssistants,
  type AiProvider,
  type AssistantDeclaration,
  type ToolContext,
} from "./index.ts";
import {
  createBudgetLedger,
  createSubagentTool,
  runSubagents,
  SubagentError,
  type SubagentTask,
} from "./subagents.ts";

interface Reply {
  reply: string;
}

const base = (key: string): AssistantDeclaration<Reply> => ({
  key,
  schemaName: `${key.replaceAll("-", "_")}_reply`,
  instructions: `You are the ${key} specialist. Answer only from your own field.`,
  scopeRules: ["Never write code."],
  audience: "public",
  tools: [],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string", maxLength: 300 } },
    },
    validate: (raw) => {
      try {
        const value = JSON.parse(raw) as Reply;
        return value.reply.trim() === "" ? { ok: false, reason: "empty" } : { ok: true, value };
      } catch {
        return { ok: false, reason: "not_json" };
      }
    },
  },
  limits: { maxSteps: 1, maxOutputTokens: 100, temperature: 0.2, historyLimit: 4 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000,
    scopeCeilingUsdMicros: 1_000_000,
    subjectHourlyLimit: 50,
    subjectDailyLimit: 100,
  },
});

const researcher = defineAssistant<Reply>(base("researcher"));
const analyst = defineAssistant<Reply>(base("analyst"));
const context: ToolContext = { principal: "ana" };
// The models of these tests are made up: they are charged the conservative price.
const pricing = createPricing({ fallback: FALLBACK_PRICE });

describe("runSubagents", () => {
  test("runs tasks side by side and returns results in the declared order", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [researcher, analyst]);
    provider.script({ reply: "sources" }, { reply: "numbers" });
    const tasks: SubagentTask<ToolContext>[] = [
      { key: "research", assistant: researcher, question: "find sources", context },
      { key: "analysis", assistant: analyst, question: "analyze numbers", context },
    ];
    const result = await runSubagents(tasks, { provider, ledger });
    expect(result.results.map((entry) => [entry.key, entry.status, entry.text])).toEqual([
      ["research", "ok", "sources"],
      ["analysis", "ok", "numbers"],
    ]);
    expect(result.isTimedOut).toBe(false);
    expect(result.isAborted).toBe(false);
    expect(provider.calls).toHaveLength(2);
    expect(await ledger.monthSpentMicros("researcher")).toBe(0);
  });

  test("a task that fails does not lose the others, and a budget of zero refuses them all", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [researcher, analyst]);
    provider.script({ reply: "kept" }, new AiProviderError("unavailable"));
    const partial = await runSubagents(
      [
        { key: "good", assistant: researcher, question: "ok", context },
        { key: "bad", assistant: analyst, question: "boom", context },
      ],
      { provider, ledger, pricing },
    );
    expect(partial.results.map((entry) => entry.status)).toEqual(["ok", "failed"]);
    expect(partial.results[0]?.text).toBe("kept");
    expect(partial.results[1]).toMatchObject({ errorCode: "provider", text: null });

    await ledger.update("researcher", { model: "vendor/priced" });
    const refused = await runSubagents(
      [{ key: "a", assistant: researcher, question: "x", context }],
      { provider, ledger, pricing },
      { budgetUsdMicros: 0 },
    );
    expect(refused.results[0]).toMatchObject({ status: "budget", errorCode: "budget" });
    expect(provider.calls).toHaveLength(2);
  });

  test("a group timeout aborts running tasks and reports timeout with partial results", async () => {
    const slow: AiProvider = {
      defaultModel: "vendor/slow",
      complete: (_request, call) =>
        new Promise((_resolve, reject) => {
          call?.signal?.addEventListener(
            "abort",
            () => reject(new AiProviderError("timeout", "aborted")),
            { once: true },
          );
        }),
    };
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [researcher, analyst]);
    const fastLedger = createFakeProvider();
    const mixed: AiProvider = {
      defaultModel: "vendor/mixed",
      complete: (request, call) =>
        request.system.includes("researcher")
          ? fastLedger.complete(request, call)
          : slow.complete(request, call),
    };
    fastLedger.script({ reply: "quick" });
    const result = await runSubagents(
      [
        { key: "quick", assistant: researcher, question: "fast", context },
        { key: "slow", assistant: analyst, question: "slow", context },
      ],
      { provider: mixed, ledger, pricing },
      { timeoutMs: 20 },
    );
    expect(result.isTimedOut).toBe(true);
    expect(result.results.find((entry) => entry.key === "quick")).toMatchObject({
      status: "ok",
      text: "quick",
    });
    expect(result.results.find((entry) => entry.key === "slow")).toMatchObject({
      status: "timeout",
    });
  });

  test("rejects duplicate keys and bad options", async () => {
    await expect(
      runSubagents(
        [
          { key: "same", assistant: researcher, question: "a", context },
          { key: "same", assistant: analyst, question: "b", context },
        ],
        { provider: createFakeProvider(), ledger: createMemoryLedger() },
      ),
    ).rejects.toThrow("declared twice");
    await expect(
      runSubagents(
        [],
        { provider: createFakeProvider(), ledger: createMemoryLedger() },
        { concurrency: 0 },
      ),
    ).rejects.toThrow("concurrency");
    await expect(
      runSubagents(
        [],
        { provider: createFakeProvider(), ledger: createMemoryLedger() },
        { timeoutMs: 0 },
      ),
    ).rejects.toThrow("timeoutMs");
  });
});

describe("createBudgetLedger", () => {
  test("counts pending reservations and settled cost against one shared limit", async () => {
    const ledger = createMemoryLedger();
    const defaults = {
      enabled: true,
      monthlyCeilingUsdMicros: 10_000,
      scopeCeilingUsdMicros: 10_000,
      subjectHourlyLimit: 100,
      subjectDailyLimit: 200,
    };
    await ledger.ensure("first", defaults);
    await ledger.ensure("second", defaults);
    const budget = createBudgetLedger(ledger, { limitUsdMicros: 100 });
    const input = {
      featureKey: "first",
      reference: "r1",
      scope: null,
      subject: null,
      model: "vendor/priced",
      estimatedMicros: 60,
      requireEnabled: true,
    };
    const first = await budget.reserve(input);
    expect(first.ok).toBe(true);
    if (!first.ok) throw new Error("expected reservation");
    expect(
      await budget.reserve({
        ...input,
        featureKey: "second",
        reference: "r2",
        estimatedMicros: 50,
      }),
    ).toEqual({
      ok: false,
      reason: "scope",
    });
    expect(budget.spentMicros()).toBe(60);
    await budget.settle(first.usageId, {
      outcome: "ok",
      inputTokens: 10,
      outputTokens: 10,
      costUsdMicros: 40,
    });
    expect(budget.spentMicros()).toBe(40);
    await budget.settle(first.usageId, {
      outcome: "ok",
      inputTokens: 10,
      outputTokens: 10,
      costUsdMicros: 40,
    });
    expect(budget.spentMicros()).toBe(40);
    expect(
      await budget.reserve({
        ...input,
        featureKey: "second",
        reference: "r2",
        estimatedMicros: 50,
      }),
    ).toMatchObject({
      ok: true,
    });
  });
});

describe("createSubagentTool", () => {
  test("delegates a question to an assistant and returns its text", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [researcher]);
    provider.script({ reply: "The answer." });
    const tool = createSubagentTool({ assistant: researcher, provider, ledger });
    expect(tool.name).toBe("researcher");
    expect(tool.access).toBe("authenticated");
    expect(tool.description).toContain("researcher");
    expect(await runTool(tool, { question: "find it" }, context)).toEqual({
      ok: true,
      output: { text: "The answer." },
    });
    expect(await runTool(tool, { question: "find it" }, { principal: null })).toEqual({
      ok: false,
      reason: "forbidden",
    });
    expect(await runTool(tool, { question: "" }, context)).toEqual({
      ok: false,
      reason: "bad_input",
    });
    provider.script(new AiProviderError("unavailable"));
    expect(await runTool(tool, { question: "again" }, context)).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(new SubagentError("provider").code).toBe("provider");
    expect(() =>
      createSubagentTool({ assistant: researcher, provider, ledger, timeoutMs: 0 }),
    ).toThrow("timeoutMs");
  });

  test("stops with the caller that gives up on it", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [researcher]);
    const tool = createSubagentTool({ assistant: researcher, provider, ledger });
    expect(
      await runTool(tool, { question: "find it" }, context, { signal: AbortSignal.abort() }),
    ).toEqual({ ok: false, reason: "failed" });
  });

  test("a failing delegated call throws a typed SubagentError for whoever owns the ledger", async () => {
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [researcher]);
    provider.script(new AiProviderError("unavailable"));
    // Calling execute directly shows the typed error that runTool intentionally hides from the model.
    const tool = createSubagentTool({ assistant: researcher, provider, ledger });
    await expect(tool.execute({ question: "x" }, context)).rejects.toMatchObject({
      name: "SubagentError",
      code: "provider",
    });
  });
});
