---
name: tropicalhub-kit-chat
description: Builds durable conversations for AI assistants with @tropicalhub/kit-chat. Use when code imports "@tropicalhub/kit-chat", or the user asks for a chat history per person, a web chat endpoint with streaming responses, tool approval screens, AG-UI streaming, a headless chat client or React chat hooks over a kit-ai assistant. Covers createChat, ChatStore, createMemoryChatStore, createPostgresChatStore, createChatServer, SSE and AG-UI events, createChatClient, createChatController, ChatProvider, useChat, useChatConversation, createFakeChatClient and runChatStoreConformance.
---

# @tropicalhub/kit-chat

Conversations for a Kit AI assistant: owner-scoped turns, pending tool approvals, a web SSE/AG-UI endpoint, a framework-free client/controller and thin React hooks. How the chat looks is the `th-chat`/`th-ui-screens` skill and the project's design system; this package is the plumbing.

## Mental model

- **`createChat`** wraps one `defineAssistant` and a `ChatStore`: `send` stores a turn, builds `history` from complete turns, calls `answer`, and saves `complete`, `approval_required` or `failed`. `decide` resumes a paused turn with `resumeAnswer` after validating decisions and the conversation `version`.
- **Ownership and idempotency:** every call carries `ownerId`; another owner's conversation answers `not_found`. `reference` is unique per owner: a retried message returns the stored turn without calling the model again.
- **Approvals:** a tool with `approve` pauses; the server keeps `pending.resume` and exposes only `pending.approvals`. `decide` takes `{ callId, decision: "approve" | "edit" | "deny", decidedBy, input?, comment? }`; stale version is `conflict`.
- **Server:** `createChatServer` returns `{ path, fetch }`; `POST` JSON streams SSE `ChatEvent`s (or AG-UI names with `protocol: "ag-ui"`), `GET` returns a snapshot/list. Disconnecting aborts the model call.
- **Client:** `createChatClient` + `createChatController`; React: `ChatProvider`, `useChat`, `useChatConversation`. No visual components.

## Setup

```ts
// server/chat.ts
import { createChat } from "@tropicalhub/kit-chat";
import { createPostgresChatStore } from "@tropicalhub/kit-chat/postgres";
import { createChatServer } from "@tropicalhub/kit-chat/server";
import { ledger, provider } from "./boot";
import { stockHelper } from "./stock-helper";

export const chat = createChat({
  assistant: stockHelper, // declare output.stream: streamedField("reply") to stream text
  store: createPostgresChatStore(sql), // apply sql/chat.sql once
  provider,
  ledger,
  text: (value) => value.reply,
});

export const chatServer = createChatServer({
  chat,
  authenticate: (request) => {
    const session = sessionOf(request);
    return session ? { ownerId: session.userId, context: { principal: session.userId } } : null;
  },
});
```

The browser side:

```ts
import { createChatClient } from "@tropicalhub/kit-chat/client";
import { createChatController } from "@tropicalhub/kit-chat/controller";

const controller = createChatController(
  createChatClient({ url: "/chat", headers: () => ({ authorization: `Bearer ${token}` }) }),
);
await controller.open("conversation-1");
const result = await controller.send("Where is order 42?");
// result.status: completed | approval_required | failed | error
```

React (headless):

```tsx
import { ChatProvider, useChatConversation } from "@tropicalhub/kit-chat/react";

<ChatProvider controller={controller}>
  <Thread conversationId={selectedId} />
</ChatProvider>;

function Thread({ conversationId }: { conversationId: string | null }) {
  const { state, send, decide, cancel, open, reset } = useChatConversation(conversationId);
  // state.turns, state.conversation?.pending?.approvals, state.isStreaming, state.error
  return null;
}
```

## Approval flow

1. `POST { action: "send", text, reference }` streams `approval_required` with `conversation.version` and `approvals`.
2. Render each approval (`title ?? tool`, `description`, `input`) and ask approve/edit/deny.
3. `controller.decide(decisions)` sends `{ action: "decide", conversationId, version, decisions }`; status returns to `completed` or pauses again if a later step needs approval.
4. A stale `version` returns `conflict`; reload with `controller.open(id)`. `invalid_decision` keeps the pending pause; `no_pending_approval` means it was already decided.

## Channels

Pass `channel: "slack"` (or another channel) and `channelRef: "<thread id>"` on send without `conversationId` to find or create the owner's conversation for that thread. The store's unique index keeps one conversation per owner/channel/reference; external adapters use this binding.

## Pitfalls

- Never generate a new `reference` when retrying a send: it pays twice. The client defaults to `crypto.randomUUID()` once per call.
- Never expose or log `pending.resume`; it holds the prompt, messages and pending tool inputs. Only `approvals` goes to the screen.
- One pending approval per conversation: another send returns `approval_pending`.
- A canceled or disconnected request marks the turn failed (`aborted` in the controller); a new message can follow.
- History sent to the model is built from complete turns only. A `working` turn left by a crash is not history.
- `createMemoryChatStore` is single-process and lost on restart; production uses `createPostgresChatStore`.
- Fakes: `createFakeChatClient` for UI tests; a real `createChat` + `createFakeProvider()` for server/approval tests; `runChatStoreConformance` for a store of your own.

Full reference: `node_modules/@tropicalhub/kit-chat/llms-full.txt` and `README.md`.
