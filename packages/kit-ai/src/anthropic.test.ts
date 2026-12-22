import { describe, expect, test } from "bun:test";
import {
  AnthropicStreamError,
  createAnthropicProvider,
  readAnthropicMessage,
} from "./anthropic.ts";
import { readServerSentEvents, type ServerEvent } from "./sse.ts";
import { AiProviderError, type CompletionRequest } from "./types.ts";

const request: CompletionRequest = {
  model: "claude-test",
  system: "rules",
  messages: [{ role: "user", content: "hi" }],
  schemaName: "answer",
  schema: {
    type: "object",
    properties: { reply: { type: "string", maxLength: 100 }, count: { type: "integer" } },
    required: ["reply"],
  },
  maxOutputTokens: 50,
  temperature: 0.2,
};

const sse = (events: readonly Record<string, unknown>[]): string =>
  events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

/** A streamed body cut into pieces of `size` bytes, so lines and characters arrive broken. */
function streamed(text: string, size = 7): Response {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (at >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(at, at + size));
        at += size;
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}

const start = {
  type: "message_start",
  message: {
    model: "claude-test",
    usage: {
      input_tokens: 10,
      cache_creation_input_tokens: 3,
      cache_read_input_tokens: 2,
      output_tokens: 1,
    },
  },
};
const textBlock = (...pieces: string[]) => [
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  ...pieces.map((text) => ({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text },
  })),
  { type: "content_block_stop", index: 0 },
];
const end = (stopReason = "end_turn", outputTokens = 9) => [
  { type: "message_delta", delta: { stop_reason: stopReason }, usage: { output_tokens: 4 } },
  { type: "ping" },
  { type: "message_delta", delta: {}, usage: { output_tokens: outputTokens } },
  { type: "message_stop" },
];

function providerFor(respond: (body: Record<string, any>) => Response) {
  const bodies: Record<string, any>[] = [];
  const provider = createAnthropicProvider({
    apiKey: "key",
    defaultModel: "claude-test",
    fetch: (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, any>;
      bodies.push(body);
      return respond(body);
    }) as unknown as typeof fetch,
  });
  return { provider, bodies };
}

describe("server-sent events", () => {
  test("are the same however the bytes are cut, a character in half included", async () => {
    const text = 'event: a\r\ndata: {"t":"€ 日本 😀"}\r\n\r\n: keep-alive\n\ndata: [DONE]\n\n';
    const expected: ServerEvent[] = [
      { event: "a", data: '{"t":"€ 日本 😀"}' },
      { event: null, data: "[DONE]" },
    ];
    for (const size of [1, 2, 3, 5, 1_000]) {
      const events: ServerEvent[] = [];
      for await (const event of readServerSentEvents(streamed(text, size).body)) events.push(event);
      expect(events).toEqual(expected);
    }
  });
});

describe("Anthropic provider", () => {
  const plain = {
    content: [{ type: "text", text: '{"reply":"Hello, all good"}' }],
    model: "claude-test",
    stop_reason: "end_turn",
    usage: {
      input_tokens: 10,
      cache_creation_input_tokens: 3,
      cache_read_input_tokens: 2,
      output_tokens: 9,
    },
  };

  test("a streamed answer is the plain one, its usage counted once, and the text grows as it arrives", async () => {
    const { provider, bodies } = providerFor((body) =>
      body.stream
        ? streamed(sse([start, ...textBlock('{"reply":"Hello', ", all", ' good"}'), ...end()]))
        : new Response(JSON.stringify(plain)),
    );
    const seen: string[] = [];
    const streamedResult = await provider.complete(request, { onText: (text) => seen.push(text) });
    expect(seen).toEqual([
      '{"reply":"Hello',
      '{"reply":"Hello, all',
      '{"reply":"Hello, all good"}',
    ]);
    expect(streamedResult).toEqual(await provider.complete(request));
    expect(streamedResult).toMatchObject({ inputTokens: 15, outputTokens: 9 });
    expect(bodies.map((body) => body.stream)).toEqual([true, undefined]);
    // Sampling is not sent, and the schema goes without what structured output rejects.
    expect(bodies[0]?.temperature).toBeUndefined();
    expect(bodies[0]?.output_config.format.schema).toEqual({
      type: "object",
      additionalProperties: false,
      properties: { reply: { type: "string" }, count: { type: "integer" } },
      required: ["reply"],
    });
  });

  test("tool asks are read from their pieces, and their turn goes back with its reasoning untouched", async () => {
    const toolTurn = [
      start,
      { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "s" } },
      {
        type: "content_block_start",
        index: 1,
        content_block: { type: "tool_use", id: "t1", name: "lookup", input: {} },
      },
      ...['{"i', 'd":7}'].map((partial_json) => ({
        type: "content_block_delta",
        index: 1,
        delta: { type: "input_json_delta", partial_json },
      })),
      { type: "content_block_stop", index: 1 },
      ...end("tool_use"),
    ];
    const { provider, bodies } = providerFor(() => streamed(sse(toolTurn)));
    const asked = await provider.complete(request, { onText: () => {} });
    expect(asked.toolCalls).toEqual([{ id: "t1", name: "lookup", input: { id: 7 } }]);
    await provider.complete(
      {
        ...request,
        messages: [
          ...request.messages,
          {
            role: "assistant",
            content: asked.content,
            toolCalls: asked.toolCalls ?? [],
            replay: asked.replay,
          },
          { role: "tool", content: "found", toolCallId: "t1", toolName: "lookup" },
        ],
      },
      { onText: () => {} },
    );
    expect(bodies[1]?.messages.slice(1)).toEqual([
      {
        role: "assistant",
        content: [
          { type: "thinking", thinking: "", signature: "s" },
          { type: "tool_use", id: "t1", name: "lookup", input: { id: 7 } },
        ],
      },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "found" }] },
    ]);
  });

  test.each([
    [
      "an error inside the stream",
      [start, ...textBlock('{"reply":"Ol'), { type: "error", error: { type: "overloaded_error" } }],
    ],
    ["a stream that ends early", [start, ...textBlock('{"reply":"Ol')]],
  ])("%s may have been charged", async (_name, events) => {
    const { provider } = providerFor(() => streamed(sse(events)));
    const failure = await provider.complete(request, { onText: () => {} }).catch((error) => error);
    expect(failure).toBeInstanceOf(AiProviderError);
    expect(failure.code).toBe("invalid_response");
    if (failure instanceof AnthropicStreamError) expect(failure.errorType).toBe("overloaded_error");
  });

  test("a refusal takes back what was streamed and still counts its tokens", async () => {
    const { provider } = providerFor(() =>
      streamed(sse([start, ...textBlock('{"reply":"Cl'), ...end("refusal")])),
    );
    const seen: string[] = [];
    const result = await provider.complete(request, { onText: (text) => seen.push(text) });
    expect(seen.at(-1)).toBe("");
    expect(result).toMatchObject({ content: "", outputTokens: 9 });
  });

  test("an answer that never matched the schema, or was refused, gives no text and no tool to run, and still counts its tokens", async () => {
    for (const stopReason of ["schema_enforcement_failed", "refusal"]) {
      const { provider } = providerFor(() =>
        Response.json({
          model: "claude-sonnet-5-6",
          stop_reason: stopReason,
          content: [
            { type: "text", text: '{"reply":"Cl' },
            { type: "tool_use", id: "t1", name: "find_order", input: {} },
          ],
          usage: { input_tokens: 5, output_tokens: 9 },
        }),
      );
      const result = await provider.complete(request);
      expect(result).toMatchObject({ content: "", outputTokens: 9 });
      expect(result.toolCalls).toBeUndefined();
    }
  });
});

describe("reading a Messages API response for a project that builds its own request", () => {
  const delta = (text: string) => ({
    type: "content_block_delta",
    delta: { type: "text_delta", text },
  });

  test("text that arrives with no block announced is still the answer, and the listener hears it grow", async () => {
    const heard: string[] = [];
    const message = await readAnthropicMessage(
      streamed(sse([start, delta("Hel"), delta("lo"), ...end()])),
      { onText: (text) => heard.push(text) },
    );
    expect(heard).toEqual(["Hel", "Hello"]);
    expect(message.content).toEqual([{ type: "text", text: "Hello" }]);
    expect(message.usage).toMatchObject({ input_tokens: 10, output_tokens: 9 });
  });

  test("a listener that throws does not break the read, and the whole text still comes back", async () => {
    let calls = 0;
    const message = await readAnthropicMessage(
      streamed(sse([start, delta("Hel"), delta("lo"), ...end()])),
      {
        onText: () => {
          calls += 1;
          throw new Error("the listener broke");
        },
      },
    );
    expect(calls).toBe(2);
    expect(message.content).toEqual([{ type: "text", text: "Hello" }]);
  });

  test("text written on a block that is not a text block is still the answer, and the block stays as it came", async () => {
    const message = await readAnthropicMessage(
      streamed(
        sse([
          start,
          { type: "content_block_start", content_block: { type: "thinking" } },
          delta("Hello"),
          ...end(),
        ]),
      ),
    );
    expect(message.content).toEqual([{ type: "thinking" }, { type: "text", text: "Hello" }]);
  });
});
