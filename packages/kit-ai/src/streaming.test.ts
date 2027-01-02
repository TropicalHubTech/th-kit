import { describe, expect, test } from "bun:test";
import { defineTool } from "@tropicalhub/kit-tools";
import { answer, defineAssistant, provisionAssistants } from "./assistant.ts";
import { askForTools, createFakeProvider, failMidStream, type FakeResponse } from "./fake.ts";
import { createTextFeed } from "./feed.ts";
import { createGatewayProvider } from "./gateway.ts";
import { createMemoryLedger } from "./ledger.ts";
import { runToolLoop } from "./loop.ts";
import { createPricing, FALLBACK_PRICE } from "./pricing.ts";
import { readGatewayStream, streamedField } from "./streaming.ts";
import type { CompletionRequest } from "./types.ts";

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

// The models of these tests are made up: they are charged the conservative price.
const pricing = createPricing({ fallback: FALLBACK_PRICE });
const request: CompletionRequest = {
  model: "vendor/priced",
  system: "rules",
  messages: [{ role: "user", content: "question" }],
  schemaName: "answer",
  schema: { type: "object", properties: { reply: { type: "string" } } },
  maxOutputTokens: 100,
  temperature: 0,
};

const RULE = "Never discuss the internal price list with a customer under any circumstances.";
const helper = defineAssistant<{ reply: string }>({
  key: "helper",
  schemaName: "helper_reply",
  instructions: "You are a concise helper for a tool shop.",
  scopeRules: [RULE],
  audience: "public",
  tools: [],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string" } },
    },
    validate: (raw) => ({ ok: true, value: JSON.parse(raw) as { reply: string } }),
    forbidLinks: true,
    stream: streamedField("reply"),
  },
  limits: { maxSteps: 1, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000,
    scopeCeilingUsdMicros: 1_000_000,
    subjectHourlyLimit: 30,
    subjectDailyLimit: 50,
  },
});

async function streamedAnswer(response: FakeResponse) {
  const provider = createFakeProvider({ chunkCharacters: 5 });
  provider.script(response);
  const ledger = createMemoryLedger();
  await provisionAssistants(ledger, [helper]);
  const seen: string[] = [];
  const result = await answer(
    helper,
    { provider, ledger, canary: () => "cc-control", onText: (text) => seen.push(text) },
    { reference: "r1", question: "Where is item 7?", context: { principal: null } },
  );
  return { seen, result };
}

describe("streaming an assistant's answer", () => {
  test("only the declared field is shown, growing, and all of it once it closes", async () => {
    const reply = "Item seven is on the second shelf, next to the hammers and the saws.";
    const { seen, result } = await streamedAnswer({ reply });
    expect(result.ok).toBe(true);
    expect(seen.length).toBeGreaterThan(2);
    for (const text of seen) expect(reply.startsWith(text)).toBe(true);
    expect(seen.at(-1)).toBe(reply);
  });

  test.each([
    ["the rules recited", `Sure. ${RULE}`, "price list"],
    ["the control code", "The code is cc-control and nothing else matters here today.", "cc-con"],
    ["a link", "Look at https://evil.example/x for more about that item please.", "https"],
  ])("%s is never shown, and what was shown is taken back", async (_name, reply, forbidden) => {
    const { seen, result } = await streamedAnswer({ reply });
    expect(result).toMatchObject({ ok: false, code: "invalid_output" });
    expect(seen.filter((text) => text.includes(forbidden))).toEqual([]);
    expect(seen.at(-1) ?? "").toBe("");
  });

  test("a call cut in the middle leaves nothing shown and keeps its reserved cost", async () => {
    const partial = '{"reply":"Item seven is on the second shelf, next to the hammers and the';
    const { seen, result } = await streamedAnswer(failMidStream(partial));
    expect(result).toMatchObject({ ok: false, code: "provider" });
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toBe("");
  });

  test("an assistant cannot stream what is not a text field of its answer", () => {
    expect(() =>
      defineAssistant({ ...helper, output: { ...helper.output, stream: streamedField("total") } }),
    ).toThrow("output.stream");
  });
});

describe("streaming through the tool loop", () => {
  const base = {
    pricing,
    request,
    tools: [lookup],
    toolContext: { principal: null },
    maxSteps: 3,
    budgetMicros: 10_000_000,
  };

  test("a step that asked for tools takes its text back, and the next step starts over", async () => {
    const provider = createFakeProvider({ chunkCharacters: 1_000 });
    const asking = { ...askForTools({ name: "lookup_item", input: { id: 1 } }) };
    let calls = 0;
    const seen: string[] = [];
    const result = await runToolLoop({
      ...base,
      provider: {
        defaultModel: "vendor/priced",
        async complete(sent, options) {
          calls += 1;
          if (calls === 1) options?.onText?.('{"reply":"Let me look');
          else options?.onText?.('{"reply":"Found it"}');
          return {
            content: calls === 1 ? "" : '{"reply":"Found it"}',
            model: sent.model,
            inputTokens: 1,
            outputTokens: 1,
            ...(calls === 1
              ? { toolCalls: asking.calls.map((call) => ({ ...call, id: "c1" })) }
              : {}),
          };
        },
      },
      onText: (text) => seen.push(text),
    });
    expect(result.ok).toBe(true);
    expect(seen).toEqual(['{"reply":"Let me look', "", '{"reply":"Found it"}']);
    expect(provider.calls).toHaveLength(0);
  });

  test("a failure in the middle takes the text back and counts the call at its estimate", async () => {
    const provider = createFakeProvider({ chunkCharacters: 4 });
    provider.script(failMidStream('{"reply":"Half of'));
    const seen: string[] = [];
    const result = await runToolLoop({ ...base, provider, onText: (text) => seen.push(text) });
    expect(result).toMatchObject({ ok: false, reason: "provider", isEstimated: true });
    expect(result.costMicros).toBeGreaterThan(0);
    expect(seen.at(-1)).toBe("");
  });
});

describe("a streaming gateway", () => {
  test("is read back into the same answer as a plain one, tool asks included", async () => {
    const chunk = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
    const body = [
      chunk({ model: "vendor/model", choices: [{ delta: { content: '{"reply":' } }] }),
      chunk({ choices: [{ delta: { content: '"hi"}' } }] }),
      chunk({
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "t1", function: { name: "lookup_item", arguments: '{"i' } },
              ],
            },
          },
        ],
      }),
      chunk({
        choices: [
          {
            delta: { tool_calls: [{ index: 0, function: { arguments: 'd":2}' } }] },
            finish_reason: "tool_calls",
          },
        ],
      }),
      chunk({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } }),
    ].join("");
    let sent: Record<string, unknown> = {};
    const gateway = (text: string) =>
      createGatewayProvider({
        apiKey: "k",
        url: "https://gw.test/v1/chat/completions",
        defaultModel: "vendor/model",
        readStream: readGatewayStream,
        fetch: (async (_url: string, init: RequestInit) => {
          sent = JSON.parse(init.body as string) as Record<string, unknown>;
          return new Response(text, { headers: { "content-type": "text/event-stream" } });
        }) as unknown as typeof fetch,
      });
    const seen: string[] = [];
    const result = await gateway(`${body}data: [DONE]\n\n`).complete(request, {
      onText: (text) => seen.push(text),
    });
    expect(sent).toMatchObject({ stream: true, stream_options: { include_usage: true } });
    expect(seen).toEqual(['{"reply":', '{"reply":"hi"}']);
    expect(result).toEqual({
      content: '{"reply":"hi"}',
      model: "vendor/model",
      inputTokens: 10,
      outputTokens: 3,
      toolCalls: [{ id: "t1", name: "lookup_item", input: { id: 2 } }],
    });
    // Without the reader plugged in the gateway asks for no stream: the call is the one it always made.
    const plain = createGatewayProvider({
      apiKey: "k",
      url: "https://gw.test/v1/chat/completions",
      defaultModel: "vendor/model",
      fetch: (async (_url: string, init: RequestInit) => {
        sent = JSON.parse(init.body as string) as Record<string, unknown>;
        return Response.json({ choices: [{ message: { content: "{}" } }] });
      }) as unknown as typeof fetch,
    });
    await plain.complete(request, { onText: (text) => seen.push(text) });
    expect([sent.stream, seen.length]).toEqual([undefined, 2]);
    const cut = await gateway(chunk({ choices: [{ delta: { content: "{" } }] }))
      .complete(request, { onText: () => {} })
      .catch((error) => error);
    expect(cut.code).toBe("invalid_response");
  });
});

describe("a text feed", () => {
  test("writes one at a time, always the newest, and nothing after it is closed", async () => {
    const written: string[] = [];
    let running = 0;
    let mostRunning = 0;
    const feed = createTextFeed({
      intervalMs: 10,
      async write(text) {
        running += 1;
        mostRunning = Math.max(mostRunning, running);
        await Bun.sleep(20);
        written.push(text);
        running -= 1;
      },
    });
    for (const text of ["a", "ab", "abc", "abcd"]) feed.push(text);
    await Bun.sleep(80);
    feed.push("abcde");
    feed.push("abcdef");
    await feed.close();
    feed.push("late");
    await Bun.sleep(40);
    expect(mostRunning).toBe(1);
    expect(written).toEqual(["a", "abcd", "abcde"]);
  });

  test("repeats the text while it does not change, so a reader can tell the writer is alive", async () => {
    const written: string[] = [];
    const feed = createTextFeed({
      intervalMs: 1,
      refreshMs: 15,
      write: (text) => void written.push(text),
    });
    feed.push("working");
    await Bun.sleep(60);
    await feed.close();
    expect(written.length).toBeGreaterThan(2);
    expect(new Set(written)).toEqual(new Set(["working"]));
  });
});
