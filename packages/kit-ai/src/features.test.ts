import { describe, expect, test } from "bun:test";
import { defineTool } from "@tropicalhub/kit-tools";
import {
  answer,
  askForTools,
  createFakeProvider,
  createMemoryLedger,
  defineAssistant,
  provisionAssistants,
  schema,
  type AiMiddleware,
  type CompletionRequest,
} from "./index.ts";
import { runToolLoop } from "./loop.ts";
import { createClassifier, createFakeDecider } from "./decisions.ts";

interface Reply {
  reply: string;
}

const tool = defineTool<{ id: number }, { name: string }>({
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
  model: "fake/default",
  system: "rules",
  messages: [{ role: "user", content: "question" }],
  schemaName: "answer",
  schema: { type: "object", properties: { reply: { type: "string" } } },
  maxOutputTokens: 100,
  temperature: 0,
};

describe("middleware", () => {
  test("beforeModel can change the request, afterModel observes it, and a block stops before the paid call", async () => {
    const provider = createFakeProvider();
    const seen: string[] = [];
    const middleware: AiMiddleware[] = [
      {
        name: "policy",
        beforeModel: ({ step, request: current }) => {
          seen.push(`before:${step}:${current.system}`);
          return { ...current, system: `${current.system} +extra` };
        },
        afterModel: ({ step }) => void seen.push(`after:${step}`),
      },
    ];
    const first = await runToolLoop({
      provider,
      request,
      tools: [tool],
      toolContext: { principal: "ana" },
      maxSteps: 2,
      budgetMicros: 10_000_000,
      middleware,
    });
    expect(first.ok).toBe(true);
    expect(seen).toEqual(["before:1:rules", "after:1"]);
    expect(provider.calls[0]?.system).toBe("rules +extra");

    const blocked = await runToolLoop({
      provider,
      request,
      tools: [tool],
      toolContext: { principal: "ana" },
      maxSteps: 2,
      budgetMicros: 10_000_000,
      middleware: [{ name: "gate", beforeModel: () => ({ block: "not allowed" }) }],
    });
    expect(blocked).toMatchObject({ ok: false, reason: "provider", providerCode: "refused" });
    expect(provider.calls).toHaveLength(1);
  });

  test("beforeTool can edit or deny a call and afterTool observes the real outcome", async () => {
    const provider = createFakeProvider();
    provider.script(askForTools({ name: "lookup_item", input: { id: 1 } }), { reply: "done" });
    const runsSeen: string[] = [];
    const result = await runToolLoop({
      provider,
      request,
      tools: [tool],
      toolContext: { principal: "ana" },
      maxSteps: 2,
      budgetMicros: 10_000_000,
      middleware: [
        {
          name: "rewrite",
          beforeTool: ({ input }) => ({ input: { id: (input as { id: number }).id + 1 } }),
          afterTool: ({ run }) => void runsSeen.push(`${run.name}:${run.outcome}`),
        },
      ],
    });
    expect(result).toMatchObject({
      ok: true,
      toolRuns: [{ outcome: "ok", output: { name: "item-2" } }],
    });
    expect(runsSeen).toEqual(["lookup_item:ok"]);

    const deniedProvider = createFakeProvider();
    deniedProvider.script(askForTools({ name: "lookup_item", input: { id: 1 } }), {
      reply: "done",
    });
    const denied = await runToolLoop({
      provider: deniedProvider,
      request,
      tools: [tool],
      toolContext: { principal: "ana" },
      maxSteps: 2,
      budgetMicros: 10_000_000,
      middleware: [{ name: "deny", beforeTool: () => ({ block: "no" }) }],
    });
    expect(denied).toMatchObject({ ok: true, toolRuns: [{ outcome: "denied" }] });
  });

  test("answer forwards middleware and a blocked call is a friendly provider code", async () => {
    const helper = defineAssistant<Reply>({
      key: "mw-helper",
      schemaName: "mw_reply",
      instructions: "Answer briefly.",
      scopeRules: ["Only answer."],
      audience: "public",
      tools: [],
      output: {
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["reply"],
          properties: { reply: { type: "string" } },
        },
        validate: (raw) => ({ ok: true, value: JSON.parse(raw) as Reply }),
      },
      limits: { maxSteps: 1, maxOutputTokens: 50, temperature: 0, historyLimit: 2 },
      defaults: {
        enabled: true,
        monthlyCeilingUsdMicros: 1_000_000,
        scopeCeilingUsdMicros: 500_000,
        subjectHourlyLimit: 10,
        subjectDailyLimit: 20,
      },
    });
    const provider = createFakeProvider();
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [helper]);
    provider.script({ reply: "ok" });
    const result = await answer(
      helper,
      { provider, ledger, middleware: [{ name: "stop", beforeModel: () => ({ block: "hold" }) }] },
      { reference: "mw-1", question: "hi", context: { principal: null } },
    );
    expect(result).toMatchObject({ ok: false, code: "provider" });
    expect(provider.calls).toHaveLength(0);
  });
});

describe("classifier", () => {
  test("yesNo, choice and score over a decision provider", async () => {
    const decider = createFakeDecider();
    const classifier = createClassifier(decider, { threshold: 0.7 });
    decider.script({ answer: 0.8 }, { answer: 0.4 }, { answer: "billing" }, { answer: 2 });
    expect(await classifier.yesNo("text", "Is it spam?")).toEqual({
      value: true,
      probability: 0.8,
    });
    expect(await classifier.yesNo("text", "Is it spam?")).toEqual({
      value: false,
      probability: 0.4,
    });
    expect(
      await classifier.choice("text", "Which team?", { billing: "Money", shipping: "Orders" }),
    ).toMatchObject({ choice: "billing", confidence: 1 });
    expect(await classifier.score("text", "How urgent?", ["low", "medium", "high"])).toEqual({
      score: 2,
      confidence: 1,
    });
    expect(decider.calls[0]?.questions.answer).toMatchObject({ type: "yesNo" });
    expect(() => createClassifier(decider, { threshold: 2 })).toThrow("threshold");
  });

  test("a language-model provider can classify through the model decider", async () => {
    const provider = createFakeProvider();
    provider.script({ answer: { probability: 0.9 } });
    const classifier = createClassifier(provider, { model: "vendor/small" });
    expect(
      await classifier.yesNo("I want my money back", "Does the customer ask for a refund?"),
    ).toEqual({
      value: true,
      probability: 0.9,
    });
    expect(provider.calls[0]?.model).toBe("vendor/small");
  });
});

describe("typed schema", () => {
  test("builds a closed object schema, infers the type, parses and rejects wrong values", () => {
    const ReplySchema = schema.object(
      {
        reply: schema.string({ maxLength: 20 }),
        tags: schema.array(schema.string(), { maxItems: 3 }),
        confidence: schema.number({ minimum: 0, maximum: 1 }),
        level: schema.enum(["low", "high"] as const),
        note: schema.nullable(schema.string()),
        optional: schema.boolean(),
      },
      { optional: ["optional"] },
    );
    expect(ReplySchema.schema).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["reply", "tags", "confidence", "level", "note"],
    });
    const value = ReplySchema.parse({
      reply: "hi",
      tags: ["a"],
      confidence: 0.5,
      level: "high",
      note: null,
    });
    expect(value.reply).toBe("hi");
    expect(value.tags).toEqual(["a"]);
    expect(value.optional).toBeUndefined();
    expect(
      ReplySchema.parseJson('{"reply":"x","tags":[],"confidence":0,"level":"low","note":"n"}'),
    ).toMatchObject({
      reply: "x",
    });
    expect(() => ReplySchema.parse({ reply: "x" })).toThrow("schema:");
    expect(() => ReplySchema.parseJson("not json")).toThrow("not JSON");
    expect(() => schema.enum([])).toThrow("at least one");
  });
});
