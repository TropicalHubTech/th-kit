import { describe, expect, test } from "bun:test";
import { defineTool } from "@tropicalhub/kit-tools";
import { createAnthropicProvider } from "./anthropic.ts";
import { answer, defineAssistant, provisionAssistants } from "./assistant.ts";
import { createMemoryLedger } from "./ledger.ts";
import { runToolLoop } from "./loop.ts";
import { createPricing } from "./pricing.ts";
import { createModelRouter } from "./router.ts";
import type { CompletionRequest } from "./types.ts";

// Claude Sonnet 5.6, per million tokens: input 2, 5-minute cache write 2.50, cache read 0.10, output 10.
const MODEL = "claude-sonnet-5-6";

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
  model: MODEL,
  system: "rules",
  messages: [{ role: "user", content: "question" }],
  schemaName: "answer",
  schema: { type: "object", properties: { reply: { type: "string" } } },
  maxOutputTokens: 100,
  temperature: 0,
};

/** The first step writes the prompt to the cache and asks for a tool; the second reads it back and answers. */
const STEPS = [
  {
    stop_reason: "tool_use",
    block: { type: "tool_use", id: "t1", name: "lookup_item", input: { id: 7 } },
    usage: {
      input_tokens: 5,
      cache_creation_input_tokens: 400,
      cache_read_input_tokens: 0,
      output_tokens: 100,
    },
  },
  {
    stop_reason: "end_turn",
    block: { type: "text", text: '{"reply":"done"}' },
    usage: {
      input_tokens: 5,
      cache_creation_input_tokens: 200,
      cache_read_input_tokens: 400,
      output_tokens: 50,
    },
  },
];
// 5*2 + 400*2.50 + 100*10, then 5*2 + 200*2.50 + 400*0.10 + 50*10. At full input price it would be 3,520.
const FIRST_MICROS = 2_010;
const LOOP_MICROS = FIRST_MICROS + 1_050;

function streamed({ block, usage, stop_reason }: (typeof STEPS)[number]): Response {
  const isText = block.type === "text";
  const events = [
    { type: "message_start", message: { model: MODEL, usage: { ...usage, output_tokens: 1 } } },
    {
      type: "content_block_start",
      index: 0,
      content_block: isText ? { type: "text", text: "" } : { ...block, input: {} },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: isText
        ? { type: "text_delta", text: block.text }
        : { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason },
      usage: { output_tokens: usage.output_tokens },
    },
    { type: "message_stop" },
  ];
  return new Response(
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

/** A provider whose API answers the steps above in turn, keeping the bodies it was sent. */
function claude() {
  const bodies: Record<string, any>[] = [];
  const provider = createAnthropicProvider({
    apiKey: "key",
    defaultModel: MODEL,
    fetch: (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, any>;
      bodies.push(body);
      const step = STEPS[(bodies.length - 1) % STEPS.length]!;
      return body.stream
        ? streamed(step)
        : Response.json({
            model: MODEL,
            stop_reason: step.stop_reason,
            content: [step.block],
            usage: step.usage,
          });
    }) as unknown as typeof fetch,
  });
  return { provider, bodies };
}

const loop = {
  request: {
    ...request,
    tools: [
      {
        name: lookup.name,
        description: lookup.description,
        inputSchema: lookup.inputSchema as Record<string, unknown>,
      },
    ],
  },
  tools: [lookup],
  toolContext: { principal: null },
  maxSteps: 3,
  budgetMicros: 10_000_000,
};

describe("prompt caching", () => {
  test.each([
    ["plain", undefined],
    ["streamed", () => {}],
  ])(
    "a %s tool loop marks the cache, repeats the prefix byte for byte and is charged what the cache costs",
    async (_name, onText) => {
      const { provider, bodies } = claude();
      const result = await runToolLoop({ ...loop, provider, onText });
      expect(result).toMatchObject({ ok: true, inputTokens: 1_010, costMicros: LOOP_MICROS });
      const [first, second] = bodies as [Record<string, any>, Record<string, any>];
      expect(second.cache_control).toEqual({ type: "ephemeral" });
      expect(second.system).toEqual([
        { type: "text", text: "rules", cache_control: { type: "ephemeral" } },
      ]);
      // What renders before the conversation, then the part of it the first step had already sent.
      const prefix = (body: Record<string, any>, turns: number) =>
        JSON.stringify([
          body.model,
          body.tools,
          body.system,
          body.output_config,
          body.cache_control,
          body.messages.slice(0, turns),
        ]);
      expect(prefix(second, first.messages.length)).toBe(prefix(first, first.messages.length));
    },
  );

  test("a single call without tools is sent as before; tool results alone are enough to cache", async () => {
    const { provider, bodies } = claude();
    await provider.complete(request);
    await provider.complete({
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: "", toolCalls: [{ id: "t1", name: "x", input: {} }] },
        { role: "tool", content: "found", toolCallId: "t1", toolName: "x" },
      ],
    });
    expect(bodies[0]?.system).toBe("rules");
    expect(bodies[0]?.cache_control).toBeUndefined();
    expect(bodies[1]?.cache_control).toEqual({ type: "ephemeral" });
  });

  test("the ledger of an answer is settled at the cache rates", async () => {
    const assistant = defineAssistant<{ reply: string }>({
      key: "helper",
      schemaName: "helper_reply",
      instructions: "Answer questions about items.",
      scopeRules: ["Never write code."],
      audience: "public",
      tools: [{ tool: lookup }],
      output: {
        schema: { type: "object", required: ["reply"], properties: { reply: { type: "string" } } },
        validate: (raw) => ({ ok: true, value: JSON.parse(raw) }),
      },
      model: MODEL,
      limits: { maxSteps: 2, maxOutputTokens: 200, temperature: 0, historyLimit: 0 },
      defaults: {
        enabled: true,
        monthlyCeilingUsdMicros: 5_000_000,
        scopeCeilingUsdMicros: 5_000_000,
        subjectHourlyLimit: 3,
        subjectDailyLimit: 5,
      },
    });
    const ledger = createMemoryLedger();
    await provisionAssistants(ledger, [assistant]);
    const result = await answer(
      assistant,
      { provider: claude().provider, ledger },
      { reference: "m1", question: "Where is item 7?", context: { principal: null } },
    );
    expect(result).toMatchObject({ ok: true, usage: { costMicros: LOOP_MICROS } });
    expect(await ledger.monthSpentMicros("helper")).toBe(LOOP_MICROS);
  });

  test("a router charges the call at the cache rates of the model that served it", async () => {
    const router = createModelRouter({
      providers: { claude: claude().provider },
      routes: { writer: [{ provider: "claude", model: MODEL }] },
      defaultRoute: "writer",
    });
    const result = await router.complete({ ...loop.request, model: "writer" });
    expect(result.costMicros).toBe(FIRST_MICROS);
  });

  const pricing = createPricing({
    prices: {
      "vendor/plain": {
        inputUsdMicrosPerMillionTokens: 1_000_000,
        outputUsdMicrosPerMillionTokens: 4_000_000,
      },
    },
  });

  test("without cache rates a read is charged as plain input, and a write never below what it costs", () => {
    expect(pricing.costMicros("vendor/plain", 1_000, 0, { cacheReadTokens: 600 })).toBe(1_000);
    expect(pricing.costMicros("vendor/plain", 1_000, 0, { cacheWriteTokens: 400 })).toBe(1_100);
  });

  test("a long prompt is charged the cache rates of its tier, the cached part counting toward it", () => {
    // 10,000*0.50 + 150,000*0.05 + 40,000*0.625
    expect(
      pricing.costMicros("claude-haiku-5-5", 200_000, 0, {
        cacheReadTokens: 150_000,
        cacheWriteTokens: 40_000,
      }),
    ).toBe(37_500);
  });

  test("a reservation covers a prompt that is written whole to the cache", () => {
    expect(pricing.estimateCostMicros(MODEL, 3_000, 0)).toBe(2_500);
    expect(pricing.estimateCostMicros("vendor/plain", 3_000, 0)).toBe(1_000);
  });
});
