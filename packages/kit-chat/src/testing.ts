import { describe, expect, test } from "bun:test";
import type { AnswerResumeState } from "@tropicalhub/kit-ai";
import type {
  ChatClient,
  ChatClientCallOptions,
  ChatClientDecideInput,
  ChatClientResult,
  ChatClientSendInput,
} from "./client.ts";
import type {
  ChatConversationSnapshot,
  ChatConversationSummary,
  ChatEvent,
  ChatToolRun,
  ChatTurn,
  PendingToolApproval,
} from "./protocol.ts";
import {
  conversationView,
  summaryOf,
  type ChatConversation,
  type ChatPending,
  type ChatStore,
} from "./store.ts";

export { createMemoryChatStore } from "./memory.ts";

const at = (minute: number): string =>
  `2026-12-29T10:${String(minute % 60).padStart(2, "0")}:00.000Z`;

const turn = (id: string, seq: number, reference: string, text: string): ChatTurn => ({
  id,
  seq,
  reference,
  userText: text,
  assistantText: `answer ${text}`,
  toolRuns: [],
  status: "complete",
  errorCode: null,
  createdAt: at(seq),
  updatedAt: at(seq),
});

const conversation = (overrides: Partial<ChatConversation> = {}): ChatConversation => ({
  id: "c1",
  ownerId: "ana",
  channel: "web",
  channelRef: null,
  assistantKey: "helper",
  createdAt: at(0),
  updatedAt: at(0),
  version: 1,
  turns: [],
  pending: null,
  ...overrides,
});

/** The rules every chat store must keep. `setup` returns a clean store for each test. */
export function runChatStoreConformance(
  name: string,
  setup: () => Promise<{ store: ChatStore }> | { store: ChatStore },
  options: { skip?: boolean } = {},
): void {
  const suite = options.skip ? describe.skip : describe;
  suite(`chat store conformance: ${name}`, () => {
    test("a conversation is reached only by its owner", async () => {
      const { store } = await setup();
      await store.create(conversation());
      expect((await store.get("ana", "c1"))?.ownerId).toBe("ana");
      expect(await store.get("bia", "c1")).toBeNull();
      expect(await store.remove("bia", "c1")).toBe(false);
      expect(await store.remove("ana", "c1")).toBe(true);
      expect(await store.remove("ana", "c1")).toBe(false);
      expect(await store.get("ana", "c1")).toBeNull();
    });

    test("save writes only at the expected version and advances it by one", async () => {
      const { store } = await setup();
      const created = conversation();
      await store.create(created);
      const first = structuredClone(created);
      first.version = 2;
      first.updatedAt = at(1);
      first.turns.push(turn("t1", 1, "m1", "hello"));
      expect(await store.save(first, 1)).toBe(true);
      expect(await store.get("ana", "c1")).toMatchObject({
        version: 2,
        updatedAt: at(1),
        turns: [{ id: "t1", reference: "m1", assistantText: "answer hello" }],
      });
      const stale = structuredClone(created);
      stale.version = 2;
      stale.updatedAt = at(2);
      expect(await store.save(stale, 1)).toBe(false);
      const wrong = structuredClone(created);
      await expect(store.save(wrong, 1)).rejects.toThrow("expectedVersion + 1");
      expect(await store.get("ana", "c1")).toMatchObject({ version: 2 });
    });

    test("an external channel thread and a turn reference are unique per owner and found by them", async () => {
      const { store } = await setup();
      const slack = conversation({
        id: "c-slack",
        channel: "slack",
        channelRef: "T1:C1:1700.1",
        turns: [turn("t1", 1, "slack-event-1", "hi")],
      });
      await store.create(slack);
      expect(await store.findByChannel("ana", "slack", "T1:C1:1700.1")).toBe("c-slack");
      expect(await store.findByChannel("bia", "slack", "T1:C1:1700.1")).toBeNull();
      await expect(
        store.create(conversation({ id: "c-2", channel: "slack", channelRef: "T1:C1:1700.1" })),
      ).rejects.toThrow();
      expect(await store.findByReference("ana", "slack-event-1")).toMatchObject({
        conversationId: "c-slack",
        turn: { id: "t1", userText: "hi" },
      });
      expect(await store.findByReference("bia", "slack-event-1")).toBeNull();
      const other = conversation({ id: "c-other", turns: [turn("t2", 1, "slack-event-1", "dup")] });
      await expect(store.create(other)).rejects.toThrow();
    });

    test("a pending approval pause is stored and read back with its opaque resume", async () => {
      const { store } = await setup();
      const created = conversation();
      await store.create(created);
      const pending: ChatPending = {
        turnId: "t1",
        approvals: [
          {
            callId: "call-1",
            tool: "issue_refund",
            title: "Issue a refund",
            description: "Refunds an order.",
            input: { amount: 12 },
          },
        ],
        resume: {
          version: 1,
          assistantKey: "helper",
          reference: "chat:c1:t1",
          scope: "chat:c1",
          subject: "ana",
          request: {
            model: "fake/default",
            system: "rules",
            schemaName: "reply",
            schema: { type: "object" },
            maxOutputTokens: 100,
            temperature: 0,
          },
          loop: {
            messages: [{ role: "user", content: "hi" }],
            step: 1,
            usage: { steps: 1, inputTokens: 1, outputTokens: 1, costMicros: 0, isEstimated: false },
            toolRuns: [],
            pending: { step: 1, calls: [] },
          },
          canary: "cc-1",
          userTexts: ["hi"],
          preloadedRuns: [],
        } satisfies AnswerResumeState,
      };
      const next = structuredClone(created);
      next.version = 2;
      next.updatedAt = at(1);
      next.turns.push({
        ...turn("t1", 1, "m1", "hi"),
        assistantText: null,
        status: "approval_required",
      });
      next.pending = pending;
      expect(await store.save(next, 1)).toBe(true);
      const read = await store.get("ana", "c1");
      expect(read?.pending).toEqual(pending);
      expect(read?.turns[0]?.status).toBe("approval_required");
      const view = conversationView(read!);
      expect(view.pending?.approvals).toEqual(pending.approvals);
      expect(JSON.stringify(view)).not.toContain("canary");
    });

    test("the list is newest first, summarizes each conversation and honors the limit", async () => {
      const { store } = await setup();
      await store.create(
        conversation({
          id: "older",
          updatedAt: at(1),
          turns: [turn("t1", 1, "r1", "old")],
        }),
      );
      await store.create(
        conversation({
          id: "newer",
          updatedAt: at(5),
          turns: [turn("t2", 1, "r2", "new"), turn("t3", 2, "r3", "newer")],
        }),
      );
      await store.create(conversation({ id: "bia", ownerId: "bia", updatedAt: at(9) }));
      const list = await store.list("ana");
      expect(list.map((item) => item.id)).toEqual(["newer", "older"]);
      expect(list[0]).toMatchObject({ turnCount: 2, lastText: "answer newer" });
      expect(await store.list("ana", { limit: 1 })).toHaveLength(1);
      await expect(store.list("ana", { limit: 0 })).rejects.toThrow("limit");
      expect((await store.list("bia")).map((item) => item.id)).toEqual(["bia"]);
    });

    test("removing a conversation takes its turns and frees its references, for its owner only", async () => {
      const { store } = await setup();
      await store.create(conversation({ turns: [turn("t1", 1, "ref-1", "hi")] }));
      expect(await store.remove("ana", "c1")).toBe(true);
      expect(await store.findByReference("ana", "ref-1")).toBeNull();
      await store.create(conversation({ id: "c2", turns: [turn("t2", 1, "ref-1", "again")] }));
      expect(await store.findByReference("ana", "ref-1")).toMatchObject({
        conversationId: "c2",
      });
    });
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Fake client for application tests: deterministic turns, scripted replies, recorded calls and failing calls.

export interface FakeChatScript {
  status?: "complete" | "approval_required" | "failed";
  text?: string;
  toolRuns?: readonly ChatToolRun[];
  approvals?: readonly PendingToolApproval[];
  errorCode?: string;
}

export interface FakeChatClientOptions {
  script?: readonly FakeChatScript[];
  now?: () => string;
  onEvent?: (event: ChatEvent) => void;
}

export interface FakeChatClient extends ChatClient {
  sent: ChatClientSendInput[];
  decided: ChatClientDecideInput[];
  script(...scripts: readonly FakeChatScript[]): void;
  failNext(error: Error): void;
}

export function createFakeChatClient(options: FakeChatClientOptions = {}): FakeChatClient {
  const scripts = [...(options.script ?? [])];
  const failures: Error[] = [];
  const conversations = new Map<string, ChatConversation>();
  const sent: ChatClientSendInput[] = [];
  const decided: ChatClientDecideInput[] = [];
  let nextConversation = 1;
  let nextTurn = 1;
  let tick = 0;
  const now = options.now ?? (() => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString());

  const emit = (listener: ChatClientCallOptions["onEvent"] | undefined, event: ChatEvent) => {
    for (const target of [options.onEvent, listener])
      if (target)
        try {
          target(event);
        } catch {
          // Ignore a broken listener.
        }
  };
  const errorResult = (
    listener: ChatClientCallOptions["onEvent"] | undefined,
    code: "not_found" | "approval_pending" | "no_pending_approval" | "conflict",
    detail?: string,
  ): ChatClientResult => {
    const event: ChatEvent = { type: "error", code, ...(detail === undefined ? {} : { detail }) };
    emit(listener, event);
    return {
      status: "error",
      error: { code, ...(detail === undefined ? {} : { detail }) },
    };
  };
  const takeScript = (): FakeChatScript => scripts.shift() ?? { status: "complete", text: "ok" };
  const snapshotOf = (conversation: ChatConversation): ChatConversationSnapshot => ({
    conversation: conversationView(conversation),
    turns: structuredClone(conversation.turns),
  });
  const applyScript = (
    conversation: ChatConversation,
    target: ChatTurn,
    script: FakeChatScript,
    listener: ChatClientCallOptions["onEvent"] | undefined,
  ): ChatClientResult => {
    target.toolRuns = script.toolRuns ?? [];
    target.updatedAt = now();
    conversation.updatedAt = target.updatedAt;
    if (script.status === "approval_required") {
      const approvals = script.approvals ?? [];
      target.assistantText = null;
      target.status = "approval_required";
      target.errorCode = null;
      conversation.pending = {
        turnId: target.id,
        approvals,
        resume: { version: 1 } as unknown as AnswerResumeState,
      };
      conversation.version += 1;
      const turnCopy = structuredClone(target);
      emit(listener, {
        type: "approval_required",
        conversation: conversationView(conversation),
        turn: turnCopy,
        approvals,
      });
      return {
        status: "approval_required",
        conversation: conversationView(conversation),
        turn: turnCopy,
        approvals,
      };
    }
    if (script.status === "failed") {
      target.assistantText = null;
      target.status = "failed";
      target.errorCode = script.errorCode ?? "provider";
      conversation.pending = null;
      conversation.version += 1;
      const turnCopy = structuredClone(target);
      emit(listener, {
        type: "turn_failed",
        conversation: conversationView(conversation),
        turn: turnCopy,
      });
      return {
        status: "failed",
        conversation: conversationView(conversation),
        turn: turnCopy,
        error: { code: target.errorCode },
      };
    }
    target.assistantText = script.text ?? "ok";
    target.status = "complete";
    target.errorCode = null;
    conversation.pending = null;
    conversation.version += 1;
    const turnCopy = structuredClone(target);
    emit(listener, {
      type: "text",
      conversationId: conversation.id,
      turnId: target.id,
      text: target.assistantText,
    });
    emit(listener, {
      type: "turn_completed",
      conversation: conversationView(conversation),
      turn: turnCopy,
    });
    return {
      status: "completed",
      conversation: conversationView(conversation),
      turn: turnCopy,
    };
  };

  return {
    sent,
    decided,
    script(...items) {
      scripts.push(...items);
    },
    failNext(error) {
      failures.push(error);
    },
    async send(input, call = {}) {
      sent.push(structuredClone(input));
      const failure = failures.shift();
      if (failure) throw failure;
      let conversation: ChatConversation;
      if (input.conversationId !== undefined) {
        const found = conversations.get(input.conversationId);
        if (!found) return errorResult(call.onEvent, "not_found", "the conversation was not found");
        conversation = found;
      } else {
        const id = `fake-conversation-${nextConversation++}`;
        const createdAt = now();
        conversation = {
          id,
          ownerId: "fake",
          channel: input.channel ?? "web",
          channelRef: input.channelRef ?? null,
          assistantKey: "fake-assistant",
          createdAt,
          updatedAt: createdAt,
          version: 1,
          turns: [],
          pending: null,
        };
        conversations.set(id, conversation);
      }
      if (conversation.pending)
        return errorResult(
          call.onEvent,
          "approval_pending",
          "decide the pending approvals before sending another message",
        );
      const createdAt = now();
      const turn: ChatTurn = {
        id: `fake-turn-${nextTurn++}`,
        seq: conversation.turns.reduce((max, entry) => Math.max(max, entry.seq), 0) + 1,
        reference: input.reference ?? `fake-ref-${nextTurn}`,
        userText: input.text,
        assistantText: null,
        toolRuns: [],
        status: "working",
        errorCode: null,
        createdAt,
        updatedAt: createdAt,
      };
      conversation.turns.push(turn);
      conversation.updatedAt = createdAt;
      conversation.version += 1;
      emit(call.onEvent, {
        type: "turn_started",
        conversation: conversationView(conversation),
        turn: structuredClone(turn),
      });
      return applyScript(conversation, turn, takeScript(), call.onEvent);
    },
    async decide(input, call = {}) {
      decided.push(structuredClone(input));
      const failure = failures.shift();
      if (failure) throw failure;
      const conversation = conversations.get(input.conversationId);
      if (!conversation)
        return errorResult(call.onEvent, "not_found", "the conversation was not found");
      const pending = conversation.pending;
      if (!pending)
        return errorResult(call.onEvent, "no_pending_approval", "nothing is waiting for approval");
      if (input.version !== conversation.version)
        return errorResult(
          call.onEvent,
          "conflict",
          "the conversation changed since the approvals were shown",
        );
      const target = conversation.turns.find((entry) => entry.id === pending.turnId);
      if (!target)
        return errorResult(call.onEvent, "no_pending_approval", "the turn was not found");
      conversation.pending = null;
      target.status = "working";
      target.updatedAt = now();
      conversation.updatedAt = target.updatedAt;
      conversation.version += 1;
      emit(call.onEvent, {
        type: "turn_started",
        conversation: conversationView(conversation),
        turn: structuredClone(target),
      });
      return applyScript(conversation, target, takeScript(), call.onEvent);
    },
    async get(conversationId) {
      const found = conversations.get(conversationId);
      return found ? snapshotOf(found) : null;
    },
    async list() {
      return [...conversations.values()]
        .toSorted((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
        .map(summaryOf) as ChatConversationSummary[];
    },
  };
}
