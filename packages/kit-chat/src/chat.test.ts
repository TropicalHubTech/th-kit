import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  AiProviderError,
  askForTools,
  createFakeProvider,
  createMemoryLedger,
  defineAssistant,
  defineTool,
  provisionAssistants,
  stripFence,
} from "@tropicalhub/kit-ai";
import { streamedField } from "@tropicalhub/kit-ai/streaming";
import { createAgUiMapper } from "./ag-ui.ts";
import { ChatError, createChat, type Chat } from "./chat.ts";
import { createChatClient, ChatClientError } from "./client.ts";
import { createChatController } from "./controller.ts";
import { createMemoryChatStore } from "./memory.ts";
import { createPostgresChatStore } from "./postgres.ts";
import { createChatServer } from "./server.ts";
import { createFakeChatClient, runChatStoreConformance } from "./testing.ts";

interface Reply {
  reply: string;
}

const refunded: number[] = [];
const refund = defineTool<{ amount: number }, { refunded: number }>({
  name: "issue_refund",
  title: "Issue a refund",
  description: "Refunds an order.",
  access: "public",
  approve: true,
  annotations: { readOnlyHint: false, destructiveHint: false },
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
    refunded.push(amount);
    return { refunded: amount };
  },
});

const assistant = defineAssistant<Reply>({
  key: "chat-helper",
  schemaName: "chat_reply",
  instructions: "You answer short questions about orders.",
  audience: "public",
  tools: [{ tool: refund }],
  output: {
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply"],
      properties: { reply: { type: "string", maxLength: 400 } },
    },
    validate: (raw) => {
      try {
        const value = JSON.parse(stripFence(raw)) as Reply;
        return value.reply.trim() === "" ? { ok: false, reason: "empty" } : { ok: true, value };
      } catch {
        return { ok: false, reason: "not_json" };
      }
    },
    stream: streamedField("reply"),
    forbidLinks: true,
  },
  limits: { maxSteps: 3, maxOutputTokens: 200, temperature: 0.2, historyLimit: 6 },
  defaults: {
    enabled: true,
    monthlyCeilingUsdMicros: 5_000_000,
    scopeCeilingUsdMicros: 1_000_000,
    subjectHourlyLimit: 50,
    subjectDailyLimit: 100,
  },
});

async function setup(store = createMemoryChatStore()) {
  refunded.length = 0;
  const provider = createFakeProvider();
  const ledger = createMemoryLedger();
  await provisionAssistants(ledger, [assistant]);
  let nextId = 0;
  let tick = 0;
  const now = () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString();
  const chat = createChat({
    assistant,
    store,
    provider,
    ledger,
    text: (value) => value.reply,
    id: () => `id-${++nextId}`,
    now,
  });
  return { store, provider, ledger, chat };
}

const parseSse = (text: string): Record<string, unknown>[] =>
  text
    .split(/\n\n/)
    .map((block) =>
      block
        .split(/\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n"),
    )
    .filter((data) => data !== "")
    .map((data) => JSON.parse(data) as Record<string, unknown>);

const context = { principal: "ana" };

describe("chat core", () => {
  test("a turn is stored, answered and idempotent by reference; history feeds the next turn", async () => {
    const { provider, chat } = await setup();
    provider.script({ reply: "The order shipped." }, { reply: "It arrives Friday." });
    const first = await chat.send({
      ownerId: "ana",
      text: "Where is my order?",
      reference: "m1",
      context,
    });
    expect(first).toMatchObject({
      status: "completed",
      turn: {
        userText: "Where is my order?",
        assistantText: "The order shipped.",
        status: "complete",
      },
      conversation: { channel: "web", channelRef: null, pending: null },
    });
    expect(provider.calls).toHaveLength(1);
    const duplicate = await chat.send({
      ownerId: "ana",
      text: "Where is my order?",
      reference: "m1",
      context,
    });
    expect(duplicate).toMatchObject({
      status: "completed",
      turn: { assistantText: "The order shipped." },
    });
    expect(provider.calls).toHaveLength(1);

    const second = await chat.send({
      ownerId: "ana",
      conversationId: first.conversation.id,
      text: "And when?",
      reference: "m2",
      context,
    });
    if (second.status !== "completed") throw new Error(second.status);
    expect(second.turn.seq).toBe(2);
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]?.messages.map((message) => message.content).join("\n")).toContain(
      "The order shipped.",
    );
  });

  test("conversations are owner-scoped, and an external channel thread maps to one conversation", async () => {
    const { provider, chat } = await setup();
    provider.script({ reply: "one" }, { reply: "two" }, { reply: "three" });
    const first = await chat.send({
      ownerId: "ana",
      text: "hi",
      reference: "s1",
      channel: "slack",
      channelRef: "T1:C1:1",
      context,
    });
    const again = await chat.send({
      ownerId: "ana",
      text: "again",
      reference: "s2",
      channel: "slack",
      channelRef: "T1:C1:1",
      context,
    });
    expect(again.conversation.id).toBe(first.conversation.id);
    expect(await chat.get("bia", first.conversation.id)).toBeNull();
    await expect(
      chat.send({
        ownerId: "bia",
        conversationId: first.conversation.id,
        text: "steal",
        reference: "s3",
        context: { principal: "bia" },
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    expect(await chat.remove("bia", first.conversation.id)).toBe(false);
    const snap = await chat.get("ana", first.conversation.id);
    expect(snap?.turns.map((turn) => turn.assistantText)).toEqual(["one", "two"]);
    expect((await chat.list("ana"))[0]).toMatchObject({
      id: first.conversation.id,
      channel: "slack",
      channelRef: "T1:C1:1",
      turnCount: 2,
    });
  });

  test("a tool with approve pauses, persists the pending approval and resumes after a decision", async () => {
    const { provider, chat } = await setup();
    provider.script(askForTools({ name: "issue_refund", input: { amount: 12 } }), {
      reply: "Refunded.",
    });
    const paused = await chat.send({
      ownerId: "ana",
      text: "Refund 12.",
      reference: "a1",
      context,
    });
    expect(paused).toMatchObject({
      status: "approval_required",
      turn: { status: "approval_required", assistantText: null },
    });
    if (paused.status !== "approval_required") throw new Error("expected pause");
    expect(paused.approvals).toMatchObject([
      { tool: "issue_refund", title: "Issue a refund", input: { amount: 12 } },
    ]);
    expect(refunded).toEqual([]);
    await expect(
      chat.send({
        ownerId: "ana",
        conversationId: paused.conversation.id,
        text: "hey",
        reference: "a2",
        context,
      }),
    ).rejects.toBeInstanceOf(ChatError);
    await expect(
      chat.decide({
        ownerId: "ana",
        conversationId: paused.conversation.id,
        version: paused.conversation.version + 1,
        decisions: [],
        context,
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      chat.decide({
        ownerId: "ana",
        conversationId: paused.conversation.id,
        version: paused.conversation.version,
        decisions: [],
        context,
      }),
    ).rejects.toMatchObject({ code: "invalid_decision" });
    const decided = await chat.decide({
      ownerId: "ana",
      conversationId: paused.conversation.id,
      version: paused.conversation.version,
      decisions: [{ callId: paused.approvals[0]!.callId, decision: "approve", decidedBy: "ana" }],
      context,
    });
    expect(decided).toMatchObject({
      status: "completed",
      turn: {
        assistantText: "Refunded.",
        status: "complete",
        toolRuns: [{ name: "issue_refund", outcome: "ok" }],
      },
      conversation: { pending: null },
    });
    expect(refunded).toEqual([12]);
    expect(provider.calls).toHaveLength(2);
    await expect(
      chat.decide({
        ownerId: "ana",
        conversationId: paused.conversation.id,
        version: paused.conversation.version,
        decisions: [{ callId: paused.approvals[0]!.callId, decision: "approve", decidedBy: "ana" }],
        context,
      }),
    ).rejects.toMatchObject({ code: "no_pending_approval" });
  });

  test("a provider failure is a failed turn, not an exception", async () => {
    const { provider, chat } = await setup();
    provider.script(new AiProviderError("unavailable"));
    const failed = await chat.send({ ownerId: "ana", text: "hi", reference: "f1", context });
    expect(failed).toMatchObject({
      status: "failed",
      turn: { status: "failed", errorCode: "provider", assistantText: null },
    });
    provider.script({ reply: "back" });
    const next = await chat.send({
      ownerId: "ana",
      conversationId: failed.conversation.id,
      text: "again",
      reference: "f2",
      context,
    });
    expect(next).toMatchObject({ status: "completed", turn: { assistantText: "back" } });
  });
});

// Store conformance: memory always, Postgres when the test database is present.
const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;
beforeAll(async () => {
  if (url && sql)
    await sql.unsafe(await Bun.file(new URL("../sql/chat.sql", import.meta.url)).text());
});
afterAll(async () => {
  if (sql) await sql.close();
});
runChatStoreConformance("memory", () => ({ store: createMemoryChatStore() }));
runChatStoreConformance(
  "postgres",
  async () => {
    if (!sql) throw new Error("no database");
    await sql`TRUNCATE kit_chat_conversations CASCADE`;
    return { store: createPostgresChatStore(sql) };
  },
  { skip: !url },
);

describe("chat web server, client and controller", () => {
  const makeServer = async (protocol: "chat" | "ag-ui" = "chat") => {
    const fixture = await setup();
    const server = createChatServer({
      chat: fixture.chat,
      protocol,
      authenticate: (request) => {
        const owner = request.headers.get("x-owner");
        return owner ? { ownerId: owner, context: { principal: owner } } : null;
      },
    });
    return { ...fixture, server };
  };
  const post = (server: ReturnType<typeof createChatServer>, body: unknown, owner = "ana") =>
    server.fetch(
      new Request("http://app.test/chat", {
        method: "POST",
        headers: { "x-owner": owner, "content-type": "application/json" },
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
  const fetchOf = (server: ReturnType<typeof createChatServer>) =>
    (async (input: RequestInfo | URL, init?: RequestInit) => {
      const response = await server.fetch(new Request(String(input), init));
      return response ?? new Response(null, { status: 404 });
    }) as typeof fetch;

  test("POST streams SSE events and GET reads the snapshot; auth and bad requests are JSON", async () => {
    const { provider, server } = await makeServer();
    provider.script({ reply: "Hello!" });
    const response = await post(server, {
      action: "send",
      text: "hi",
      reference: "w1",
    });
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toContain("text/event-stream");
    const events = parseSse(await response!.text());
    expect(events[0]?.type).toBe("turn_started");
    expect(events.some((event) => event.type === "text")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "turn_completed",
      turn: { assistantText: "Hello!" },
    });
    const lastEvent = events.at(-1);
    if (!lastEvent) throw new Error("no events");
    const conversationId = (lastEvent.conversation as { id: string }).id;
    const snapshot = await server.fetch(
      new Request(`http://app.test/chat?conversationId=${conversationId}`, {
        method: "GET",
        headers: { "x-owner": "ana" },
      }),
    );
    expect(await snapshot?.json()).toMatchObject({
      conversation: { id: conversationId },
      turns: [{ assistantText: "Hello!" }],
    });
    const list = await server.fetch(
      new Request("http://other.test/chat", { headers: { "x-owner": "ana" } }),
    );
    expect(await list?.json()).toMatchObject({ conversations: [{ id: conversationId }] });
    const noOwner = await server.fetch(new Request("http://app.test/chat", { method: "GET" }));
    expect(noOwner?.status).toBe(401);
    const bad = await post(server, "{ not json");
    expect(bad?.status).toBe(400);
    const wrongType = await server.fetch(
      new Request("http://app.test/chat", {
        method: "POST",
        headers: { "x-owner": "ana", "content-type": "text/plain" },
        body: "hi",
      }),
    );
    expect(wrongType?.status).toBe(415);
    expect(await server.fetch(new Request("http://app.test/other"))).toBeNull();
  });

  test("a POST from another owner is isolated from the conversation", async () => {
    const { provider, server } = await makeServer();
    provider.script({ reply: "mine" }, { reply: "other" });
    const first = parseSse(
      await (await post(server, { action: "send", text: "hi", reference: "o1" }))!.text(),
    );
    const firstLast = first.at(-1);
    if (!firstLast) throw new Error("no events");
    const conversationId = (firstLast.conversation as { id: string }).id;
    const foreign = await post(
      server,
      { action: "send", conversationId, text: "steal", reference: "o2" },
      "bia",
    );
    const events = parseSse(await foreign!.text());
    expect(events.at(-1)).toMatchObject({ type: "error", code: "not_found" });
    const biaList = await server.fetch(
      new Request("http://app.test/chat", { headers: { "x-owner": "bia" } }),
    );
    expect(await biaList?.json()).toEqual({ conversations: [] });
  });

  test("client and controller stream a turn, keep state stable and handle approval decisions", async () => {
    const { provider, server } = await makeServer();
    provider.script({ reply: "Hi there." });
    const client = createChatClient({
      url: "http://app.test/chat",
      headers: { "x-owner": "ana" },
      fetch: fetchOf(server),
    });
    const controller = createChatController(client);
    let notifications = 0;
    controller.subscribe(() => {
      notifications += 1;
    });
    const result = await controller.send("hello", { reference: "c1" });
    expect(result.status).toBe("completed");
    const state = controller.getState();
    expect(state.isStreaming).toBe(false);
    expect(state.turns).toHaveLength(1);
    expect(state.turns[0]?.assistantText).toBe("Hi there.");
    expect(state.conversation?.pending).toBeNull();
    expect(notifications).toBeGreaterThan(0);
    expect(await client.get(state.conversation!.id)).toMatchObject({
      turns: [{ assistantText: "Hi there." }],
    });
    expect(await client.list()).toMatchObject([{ id: state.conversation!.id }]);

    provider.script(askForTools({ name: "issue_refund", input: { amount: 7 } }), {
      reply: "Done.",
    });
    const paused = await controller.send("refund 7", { reference: "c2" });
    expect(paused).toMatchObject({ status: "approval_required" });
    const pending = controller.getState().conversation?.pending?.approvals;
    expect(pending).toHaveLength(1);
    const approved = await controller.decide([
      { callId: pending![0]!.callId, decision: "approve", decidedBy: "ana" },
    ]);
    expect(approved).toMatchObject({ status: "completed" });
    expect(controller.getState().turns.at(-1)).toMatchObject({
      assistantText: "Done.",
      status: "complete",
    });

    const noAuth = createChatClient({
      url: "http://app.test/chat",
      fetch: fetchOf(server),
    });
    expect(await noAuth.send({ text: "hi", reference: "c3" })).toMatchObject({
      status: "error",
      error: { code: "unauthenticated" },
    });
    await expect(noAuth.get("missing")).rejects.toBeInstanceOf(ChatClientError);
  });

  test("AG-UI mode streams AG-UI events", async () => {
    const { provider, server } = await makeServer("ag-ui");
    provider.script({ reply: "Agui!" });
    const response = await post(server, { action: "send", text: "hi", reference: "g1" });
    const events = parseSse(await response!.text());
    expect(events[0]).toMatchObject({ type: "RUN_STARTED" });
    expect(events.some((event) => event.type === "TEXT_MESSAGE_CONTENT")).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "RUN_FINISHED" });
  });

  test("a disconnected SSE stream aborts the signal passed to the chat", async () => {
    let seen: AbortSignal | undefined;
    const chat = {
      assistantKey: "stub",
      send(input: { signal?: AbortSignal }) {
        seen = input.signal;
        return new Promise((resolve) => {
          input.signal?.addEventListener(
            "abort",
            () =>
              resolve({
                status: "failed" as const,
                conversation: {
                  id: "c",
                  channel: "web",
                  channelRef: null,
                  assistantKey: "stub",
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                  version: 1,
                  pending: null,
                },
                turn: {
                  id: "t",
                  seq: 1,
                  reference: "r",
                  userText: "",
                  assistantText: null,
                  toolRuns: [],
                  status: "failed" as const,
                  errorCode: "aborted",
                  createdAt: "2026-01-01T00:00:00.000Z",
                  updatedAt: "2026-01-01T00:00:00.000Z",
                },
              }),
            { once: true },
          );
        });
      },
    } as unknown as Chat<{ principal: string | null }>;
    const server = createChatServer({
      chat,
      authenticate: () => ({ ownerId: "ana", context: { principal: "ana" } }),
    });
    const response = await server.fetch(
      new Request("http://app.test/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "send", text: "hi", reference: "d1" }),
      }),
    );
    await Promise.resolve();
    await response?.body?.cancel();
    await Promise.resolve();
    expect(seen?.aborted).toBe(true);
  });
});

describe("fake chat client", () => {
  test("scripts turns, records calls, streams events and handles approval decisions", async () => {
    const fake = createFakeChatClient({
      script: [
        {
          status: "approval_required",
          approvals: [
            { callId: "call-1", tool: "issue_refund", description: "Refunds.", input: {} },
          ],
        },
        { status: "complete", text: "Refunded." },
      ],
    });
    const events: string[] = [];
    const paused = await fake.send(
      { text: "refund", reference: "r1" },
      { onEvent: (event) => events.push(event.type) },
    );
    expect(paused).toMatchObject({
      status: "approval_required",
      approvals: [{ callId: "call-1" }],
    });
    expect(events).toEqual(["turn_started", "approval_required"]);
    const conversationId = paused.conversation!.id;
    const version = paused.conversation!.version;
    const done = await fake.decide({
      conversationId,
      version,
      decisions: [{ callId: "call-1", decision: "approve", decidedBy: "ana" }],
    });
    expect(done).toMatchObject({ status: "completed", turn: { assistantText: "Refunded." } });
    expect(fake.sent).toHaveLength(1);
    expect(fake.decided).toHaveLength(1);
    expect(await fake.get(conversationId)).toMatchObject({
      turns: [{ assistantText: "Refunded.", status: "complete" }],
    });
    expect(await fake.list()).toMatchObject([{ id: conversationId, turnCount: 1 }]);
    expect(await fake.get("missing")).toBeNull();
    fake.failNext(new Error("offline"));
    await expect(fake.send({ text: "x" })).rejects.toThrow("offline");
  });
});

describe("AG-UI mapper", () => {
  test("snapshots become text deltas, tool runs become tool-call events and approvals end the run with a custom event", () => {
    const mapper = createAgUiMapper();
    const conversation = {
      id: "c1",
      channel: "web",
      channelRef: null,
      assistantKey: "helper",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      version: 2,
      pending: null,
    };
    const turn = {
      id: "t1",
      seq: 1,
      reference: "r1",
      userText: "hi",
      assistantText: null,
      toolRuns: [],
      status: "working" as const,
      errorCode: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const events = [
      ...mapper.push({ type: "turn_started", conversation, turn }),
      ...mapper.push({ type: "text", conversationId: "c1", turnId: "t1", text: "Hel" }),
      ...mapper.push({ type: "text", conversationId: "c1", turnId: "t1", text: "Hello" }),
      ...mapper.push({
        type: "tool",
        conversationId: "c1",
        turnId: "t1",
        run: { callId: "call1", name: "issue_refund", outcome: "ok" },
      }),
      ...mapper.push({
        type: "approval_required",
        conversation: { ...conversation, pending: { approvals: [] } },
        turn: { ...turn, status: "approval_required" },
        approvals: [],
      }),
    ];
    expect(events.map((event) => event.type)).toEqual([
      "RUN_STARTED",
      "TEXT_MESSAGE_START",
      "TEXT_MESSAGE_CONTENT",
      "TEXT_MESSAGE_CONTENT",
      "TOOL_CALL_START",
      "TOOL_CALL_ARGS",
      "TOOL_CALL_END",
      "TOOL_CALL_RESULT",
      "TEXT_MESSAGE_END",
      "CUSTOM",
      "RUN_FINISHED",
    ]);
    expect(
      events.filter((event) => event.type === "TEXT_MESSAGE_CONTENT").map((event) => event.delta),
    ).toEqual(["Hel", "lo"]);
  });
});
