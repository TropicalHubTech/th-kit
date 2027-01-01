<div align="center">

# 💬 @tropicalhub/kit-chat

**Conversations around a Kit AI assistant: owner-scoped history, pending approvals, a web SSE/AG-UI transport, a framework-free client and thin React hooks.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-chat?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-chat)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-chat?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-chat)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)

</div>

---

## ✨ Why

- 🧵 **A conversation is durable.** Turns, tool runs and a pending approval pause live in a store (memory for tests, Postgres for production), owned by one person and keyed by an inbound `reference` so a retried message is answered once.
- ✋ **Approvals survive the request.** When a tool declares `approve`, the assistant pauses, the conversation stores the pending approvals and opaque `kit-ai` resume state on the server, and `decide` continues the same turn without repeating the paid model call.
- 📡 **One web transport, two shapes.** `POST` streams server-sent events (`ChatEvent` by default, or AG-UI event names with `protocol: "ag-ui"`); disconnecting aborts the model call. `GET` reads a conversation snapshot or the list.
- 🧠 **Headless client and React hooks.** `createChatClient` speaks the endpoint with an injected `fetch` and headers hook; `createChatController` keeps turns by id, streaming text and pending approvals; `ChatProvider` + `useChat` are the thin React layer. No visual components: the screen uses the project's own design system.
- 🔌 **Channels are a binding.** A conversation can be bound to `channel` + `channelRef` (a Slack thread, a help-desk thread, a mail thread), so the same assistant and store serve every channel.
- 🪶 **Tests without a model or server.** `createFakeChatClient` scripts turns, approvals and failures; `runChatStoreConformance` runs against memory and any store of your own.

## 📦 Install

```bash
bun add @tropicalhub/kit-chat @tropicalhub/kit-ai
```

## 🚀 Quick start

Apply `sql/chat.sql` (idempotent) and declare the chat around your assistant:

```ts
import { createChat } from "@tropicalhub/kit-chat";
import { createPostgresChatStore } from "@tropicalhub/kit-chat/postgres";
import { createChatServer } from "@tropicalhub/kit-chat/server";
import { ledger, provider } from "./boot"; // kit-ai provider and ledger
import { stockHelper } from "./stock-helper"; // defineAssistant(...) from kit-ai

const chat = createChat({
  assistant: stockHelper,
  store: createPostgresChatStore(sql),
  provider,
  ledger,
  text: (value) => value.reply, // what the screen shows for a completed answer
});

const server = createChatServer({
  chat,
  authenticate: (request) => {
    const session = sessionFrom(request);
    return session ? { ownerId: session.userId, context: { principal: session.userId } } : null;
  },
});

Bun.serve({
  fetch: (request) => server.fetch(request) ?? new Response("Not found", { status: 404 }),
});
```

The endpoint answers:

- `POST /chat` with `{ action: "send", text, reference?, conversationId?, channel?, channelRef? }` or `{ action: "decide", conversationId, version, decisions }`, streaming SSE events.
- `GET /chat?conversationId=...` (one conversation snapshot) or `GET /chat` (the person's conversations).

In the browser or app, use the framework-free client:

```ts
import { createChatClient } from "@tropicalhub/kit-chat/client";
import { createChatController } from "@tropicalhub/kit-chat/controller";

const client = createChatClient({
  url: "/chat",
  headers: () => ({ authorization: `Bearer ${token}` }),
});
const chat = createChatController(client);
await chat.open("conversation-1");
const result = await chat.send("Where is order 42?");
```

Or mount the React hook layer (headless: no markup comes from the package):

```tsx
import { ChatProvider, useChatConversation } from "@tropicalhub/kit-chat/react";

function Thread({ id }: { id: string | null }) {
  const { state, send, decide, cancel } = useChatConversation(id);
  // render state.turns, state.conversation?.pending.approvals, state.isStreaming, state.error
  return null;
}
```

## 🧭 Core concepts

### Conversation, turn and ownership

A `ChatConversation` has `id`, `ownerId`, `channel` (`"web"` by default), `channelRef`, `assistantKey`, a bumping `version`, its `turns` and at most one `pending` approval pause. Every read and write carries the owner: another person's conversation answers `null`/`not_found`. `reference` is the inbound idempotency key, unique per owner: a retry with the same reference returns the stored turn without calling the model again.

A turn has `id`, `seq`, `reference`, `userText`, `assistantText`, `toolRuns` (`callId`, `name`, `outcome`), `status` (`working | complete | approval_required | failed`), `errorCode` and timestamps. `Chat.send` stores the user turn as `working` before calling the model, then updates it to `complete`, `approval_required` or `failed`. `turn_failed` carries only a code (never the model's text or a technical message). History for the next turn is built from complete turns only.

If a conversation has a pending approval, a new `send` answers `approval_pending`; decide first. A pending call that fails validation or conflicts keeps the stored pending pause so the client can reload and retry.

### Approvals

A tool with `approve` (from `@tropicalhub/kit-tools`) pauses `answer`. The conversation stores `{ turnId, approvals, resume }` (the `resume` is opaque and never sent to a client), and the server emits `approval_required` with the public approvals. `version` in the event/snapshot is what the decision must quote:

```ts
const decision = await chat.decide({
  ownerId: "ana",
  conversationId: state.conversation.id,
  version: state.conversation.version,
  decisions: [
    { callId: approval.callId, decision: "approve", decidedBy: "ana" },
    // or { callId, decision: "edit", input: { amount: 5 }, decidedBy: "ana" }
    // or { callId, decision: "deny", decidedBy: "ana" }
  ],
  context: { principal: "ana" },
});
```

The paid call from the paused answer is not repeated; `resumeAnswer` reserves only the remaining steps. A stale `version` answers `conflict`; an incomplete/unknown/duplicate decision answers `invalid_decision` without losing the pending pause; a second decision after completion answers `no_pending_approval`.

### Channels

`channel` + `channelRef` bind a conversation to an external thread (for example `channel: "slack"`, `channelRef: "T1:C1:1700.1"`). Sending without `conversationId` finds the existing conversation for that owner/channel/reference or creates one; the unique index in Postgres enforces one conversation per thread. This is the contract adapters for Slack, mail or a help desk build on; the conversation store itself is channel-agnostic.

### Web transport and AG-UI

`createChatServer({ chat, authenticate, path?, protocol?, maxBytes?, origins? })` returns `{ path, fetch }`. `fetch` returns `null` for another address. `POST` requires `content-type: application/json`, validates the body, and streams SSE `data: {json}\n\n` events: `turn_started`, `text` (the full text so far, not a delta), `tool`, `approval_required`, `turn_completed`, `turn_failed`, `error`. The request's `AbortSignal` is passed to `kit-ai`; canceling the response body aborts the model call too.

With `protocol: "ag-ui"`, the same server emits AG-UI event names: `RUN_STARTED`, `TEXT_MESSAGE_START/CONTENT/END` (snapshot text is turned into deltas), `TOOL_CALL_START/ARGS/END/RESULT`, `CUSTOM` `chat.approval_required`, `RUN_FINISHED` and `RUN_ERROR`. `@tropicalhub/kit-chat/ag-ui` also exports `createAgUiMapper` for a custom transport.

### Client, controller and React

- `createChatClient({ url, headers?, fetch?, onEvent? })` has `send`, `decide`, `get`, `list`. `send`/`decide` return `{ status: "completed" | "approval_required" | "failed" | "error", conversation?, turn?, approvals?, error? }`; HTTP failures become `status: "error"` with the server code (`unauthenticated` on 401, etc.). `get` returns `null` on 404 and `list` returns the summaries. `headers` may be a function read on every request.
- `createChatController(client)` is the headless state: `state` (`conversation`, `turns` reconciled by id/seq, `isStreaming`, `error`), `subscribe`, `open`, `reset`, `send`, `decide`, `cancel`. `cancel()` aborts an in-flight request and marks a working turn as failed with code `aborted`.
- `@tropicalhub/kit-chat/react` exports `ChatProvider`, `useChatController`, `useChat` and `useChatConversation(conversationId | null)`. They subscribe to the controller through `useSyncExternalStore`; there is no visual component, so the project's own primitives and design tokens draw the screen.

### Rails: Postgres store

`createPostgresChatStore(sql)` uses the tables and indexes in `sql/chat.sql` (idempotent): `kit_chat_conversations` (`id`, `owner_id`, `channel`, `channel_ref`, `assistant_key`, `version`, `pending jsonb`, timestamps) and `kit_chat_turns` (turns, unique `(conversation_id, seq)` and `(owner_id, reference)`). `save` is one transaction guarded by `UPDATE ... WHERE version = expectedVersion`; `createMemoryChatStore()` keeps the same rules in one process for tests and development.

A store of your own can be checked with `runChatStoreConformance(name, setup)` from `@tropicalhub/kit-chat/testing` (the memory and Postgres stores run it in the package tests).

## 🧪 Testing

- `createFakeChatClient({ script?, now?, onEvent? })` from `@tropicalhub/kit-chat/testing`: deterministic conversations, `script(...)` queues `{ status, text, toolRuns, approvals, errorCode }`, `calls` are recorded in `sent`/`decided`, `failNext(error)` makes the next call reject, and `get`/`list` read the in-memory state.
- `createMemoryChatStore()` and `createPostgresChatStore(sql)` implement the same `ChatStore`; `runChatStoreConformance` proves owner isolation, versioned saves, channel/reference uniqueness, pending persistence, listing and removal.
- For a model-less server test, point `createChatServer` at a `createChat` with `createFakeProvider()` and `createMemoryLedger()` from `kit-ai`, or script the client with `createFakeChatClient`.

## 🧩 Pitfalls

1. **Every send needs a stable `reference`.** Generate it once per user message (the client does `crypto.randomUUID()` when absent); a new reference on retry answers twice and pays twice.
2. **The pending `resume` is server-only.** The store keeps it; `conversationView` only exposes `pending.approvals`. Never put `resume` in a client payload or a log.
3. **`version` guards stale decisions.** Send the version from the `approval_required` event/snapshot; a newer write answers `conflict` and the screen reloads the conversation.
4. **One pending approval per conversation.** Another send answers `approval_pending`; the user must approve, edit or deny first.
5. **Cancellation is a failed turn.** A disconnected or canceled request aborts the signal; the turn is saved as `failed` (`aborted` locally, or the provider code on the server) and a new message can follow.
6. **The server trusts `authenticate`, not the body.** `ownerId` and the tool `context` come from the session; a body cannot choose another owner's conversation.
7. **History is complete turns only.** Failed and pending turns are not fed back to the model; a `working` turn left by a crash should be treated as failed by the application.
8. **Channel references are unique per owner.** Reuse the same `channel`/`channelRef` to continue the same thread; a different owner's thread stays separate.
9. **No visual components.** The React layer is hooks only; text, layout and states are the project's design system (`th-2027` / `th-ui-screens`).
10. **AG-UI text is delta-based.** A snapshot that replaces an earlier attempt cannot retract content already sent as a delta; the mapper only appends when the snapshot grows.

## 🤝 Pairs well with

- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai): the assistant, `answer`, `resumeAnswer`, ledger and tool approval.
- 🧰 [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools): the tool declarations and `approve` gates.
- 📡 [`@tropicalhub/kit-realtime`](https://www.npmjs.com/package/@tropicalhub/kit-realtime): broadcast side events to other screens if needed.
- 💬 `th-chat` skill (plugin): how the chat screen looks and behaves; this package is the server and client plumbing behind it.

## 🤖 For AI agents

This package ships an agent skill in `skills/tropicalhub-kit-chat/SKILL.md`, plus `AGENTS.md`, `llms.txt` and `llms-full.txt`.

## 📄 License

MIT © Tropical Hub
