import { describe, expect, test } from "bun:test";
import { createGatewayProvider, loadAiProvider } from "./gateway.ts";
import { AiProviderError, type AiErrorCode, type CompletionRequest } from "./types.ts";

const request: CompletionRequest = {
  model: "vendor/model",
  system: "rules",
  messages: [
    { role: "user", content: "hi" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "lookup_item", input: { id: 1 } }],
    },
    { role: "tool", content: "{}", toolCallId: "c1", toolName: "lookup_item" },
  ],
  schemaName: "answer",
  schema: { type: "object" },
  maxOutputTokens: 50,
  temperature: 0.2,
  tools: [{ name: "lookup_item", description: "d", inputSchema: { type: "object" } }],
};
const answerWith = (status: number, body: unknown): typeof fetch =>
  (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
    })) as unknown as typeof fetch;
const make = (fetchImpl: typeof fetch) =>
  createGatewayProvider({
    apiKey: "k",
    url: "https://gw.test/v1/chat/completions",
    defaultModel: "vendor/model",
    fetch: fetchImpl,
  });

describe("gateway provider", () => {
  test("sends the OpenAI dialect with schema, tools and the tool turns, and parses text, usage and tool asks", async () => {
    let sent: Record<string, any> = {};
    let auth = "";
    const provider = make((async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      auth = (init.headers as Record<string, string>).Authorization ?? "";
      return new Response(
        JSON.stringify({
          model: "vendor/model",
          choices: [
            {
              message: {
                content: "",
                tool_calls: [
                  { id: "t1", function: { name: "lookup_item", arguments: '{"id":2}' } },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 3 },
        }),
      );
    }) as unknown as typeof fetch);
    const result = await provider.complete(request);
    expect(auth).toBe("Bearer k");
    expect(sent.response_format.json_schema).toMatchObject({ name: "answer", strict: true });
    expect(sent.tools[0].function.name).toBe("lookup_item");
    expect(sent.messages[2]).toMatchObject({
      role: "assistant",
      content: null,
      tool_calls: [{ id: "c1", type: "function" }],
    });
    expect(sent.messages[3]).toMatchObject({ role: "tool", tool_call_id: "c1" });
    expect(result).toMatchObject({
      inputTokens: 10,
      outputTokens: 3,
      toolCalls: [{ id: "t1", name: "lookup_item", input: { id: 2 } }],
    });
  });

  test.each<[number, AiErrorCode]>([
    [400, "model_unknown"],
    [404, "model_unknown"],
    [401, "refused"],
    [403, "refused"],
    [429, "unavailable"],
    [503, "unavailable"],
  ])("status %d becomes %s without the body in the message", async (status, code) => {
    const error = await make(answerWith(status, "echo of the prompt: secret"))
      .complete(request)
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AiProviderError);
    expect((error as AiProviderError).code).toBe(code);
    expect((error as AiProviderError).message).not.toContain("secret");
  });

  test("an answer that is not a completion is invalid_response (maybe charged)", async () => {
    const error = await make(answerWith(200, { choices: [] }))
      .complete(request)
      .catch((caught: unknown) => caught);
    expect((error as AiProviderError).code).toBe("invalid_response");
  });

  test("a network failure is unavailable and an abort is timeout", async () => {
    const failing = make((async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch);
    expect(
      ((await failing.complete(request).catch((caught: unknown) => caught)) as AiProviderError)
        .code,
    ).toBe("unavailable");
    const timing = make((async () => {
      throw new DOMException("t", "TimeoutError");
    }) as unknown as typeof fetch);
    expect(
      ((await timing.complete(request).catch((caught: unknown) => caught)) as AiProviderError).code,
    ).toBe("timeout");
  });
});

describe("loadAiProvider", () => {
  test("the fake is refused when deployed", () => {
    expect(() => loadAiProvider({ AI_PROVIDER: "fake" }, true)).toThrow("only for development");
  });
  test("deployed without a key every call fails friendly instead of throwing at boot", async () => {
    const provider = loadAiProvider({ AI_MODEL: "vendor/model" }, true);
    expect(
      ((await provider.complete(request).catch((caught: unknown) => caught)) as AiProviderError)
        .code,
    ).toBe("not_configured");
  });
  test("there is no built-in model: a missing one throws with the fix", () => {
    expect(() => loadAiProvider({ AI_GATEWAY_API_KEY: "k", AI_PROVIDER: "gateway" }, true)).toThrow(
      "AI_MODEL is required",
    );
  });
});

test("auto format falls back to the JSON object with the schema in the prompt and remembers the model", async () => {
  const calls: { url: string; body: Record<string, any>; headers: Record<string, string> }[] = [];
  const provider = createGatewayProvider({
    apiKey: "k",
    url: "https://gw.test/v1/chat/completions",
    defaultModel: "vendor/model",
    format: "auto",
    reasoning: true,
    headers: () => ({ "X-Session": "s1" }),
    body: { thinking: { type: "disabled" } },
    fetch: (async (url: string, init: RequestInit) => {
      calls.push({
        url,
        body: JSON.parse(init.body as string),
        headers: init.headers as Record<string, string>,
      });
      if (calls.length === 1) return new Response("no", { status: 400 });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '{"ok":true}' } }],
          usage: { prompt_tokens: 1, completion_tokens: 2 },
        }),
      );
    }) as unknown as typeof fetch,
  });
  const { tools: _tools, ...plain } = request;
  const first = await provider.complete(plain);
  expect(first.content).toBe('{"ok":true}');
  expect(calls).toHaveLength(2);
  expect(calls[0]?.body.response_format.type).toBe("json_schema");
  expect(calls[1]?.body.response_format).toEqual({ type: "json_object" });
  expect(calls[1]?.body.messages[0].content).toContain("JSON Schema");
  expect(calls[1]?.body.thinking).toEqual({ type: "disabled" });
  expect(calls[1]?.body.reasoning).toBeUndefined();
  expect(calls[0]?.headers["X-Session"]).toBe("s1");
  await provider.complete(plain);
  expect(calls).toHaveLength(3);
  expect(calls[2]?.body.response_format).toEqual({ type: "json_object" });
});

test("fallbackUrl answers when the first address refuses the key and stays the address after it", async () => {
  const urls: string[] = [];
  let calls = 0;
  const provider = createGatewayProvider({
    apiKey: "k",
    url: "https://primary.test/chat",
    fallbackUrl: "https://fallback.test/chat",
    defaultModel: "vendor/model",
    reasoning: true,
    fetch: (async (url: string) => {
      urls.push(url);
      calls += 1;
      if (calls === 1) return new Response("no", { status: 403 });
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
    }) as unknown as typeof fetch,
  });
  const { tools: _tools, ...plain } = request;
  await provider.complete(plain);
  await provider.complete(plain);
  expect(urls).toEqual([
    "https://primary.test/chat",
    "https://fallback.test/chat",
    "https://fallback.test/chat",
  ]);
});
