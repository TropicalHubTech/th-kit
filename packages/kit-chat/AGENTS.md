# @tropicalhub/kit-chat

Conversations around a Kit AI assistant: owner-scoped conversation store (memory and Postgres), pending tool approvals, web SSE/AG-UI transport, framework-free client/controller and thin React hooks.

## What the app declares

1. **The tables:** apply `sql/chat.sql` (idempotent), or give `createPostgresChatStore(sql)` the database connection. `createMemoryChatStore()` is for tests.
2. **The chat:** `createChat({ assistant, store, provider, ledger, pricing?, text: (value) => string, id?, now?, log? })` around one `defineAssistant` (usually one that declares `output.stream: streamedField("reply")` so text events stream).
3. **The web endpoint:** `createChatServer({ chat, authenticate, path?, protocol?, maxBytes?, origins? })` mounted in `Bun.serve`; `authenticate` returns `{ ownerId, context }` or null (401). `protocol: "ag-ui"` emits AG-UI event names instead of `ChatEvent`.
4. **The screen:** `createChatClient({ url, headers?, fetch?, onEvent? })` + `createChatController(client)` + `<ChatProvider controller>` + `useChat` / `useChatConversation`. The package has no visual components.

## Conversation rules

- **Ownership:** every store call carries `ownerId`; another owner's conversation answers `null`/`not_found`. The server takes `ownerId` and tool `context` from `authenticate`, never from the body.
- **Idempotency:** `send` takes a `reference` unique per owner. The same reference returns the stored turn without calling the model again; the unique `(owner_id, reference)` index enforces it in Postgres. A retry with the same reference and another conversation answers `conflict`.
- **Turns:** `ChatTurn` has `id`, `seq`, `reference`, `userText`, `assistantText`, `toolRuns` (`callId`, `name`, `outcome`), `status` (`working | complete | approval_required | failed`), `errorCode` and timestamps. The turn is stored as `working` before the model call and updated to `complete`/`approval_required`/`failed`. `errorCode` is a code, never model text. History for the model comes from complete turns only.
- **Approvals:** a tool with `approve` pauses `answer`; the conversation stores `pending: { turnId, approvals, resume }` (`resume` is opaque and server-only) and `decide` validates `version === conversation.version` and the decisions, then resumes with `resumeAnswer` without repeating the paid call. Decisions are `approve`, `edit` (revalidated input) or `deny`, each with `decidedBy`. Stale version is `conflict`; bad decisions are `invalid_decision` and leave the pending pause stored; no pending is `no_pending_approval`; another send while pending is `approval_pending`.
- **Channels:** `channel` (default `"web"`) + `channelRef` bind a conversation to an external thread per owner; `send` without `conversationId` finds/creates it. The store is channel-agnostic; Slack/mail help-desk adapters build on this contract.
- **Store contract:** `create({ version: 1 })`, `get(ownerId, id)`, `save(conversation, expectedVersion)` (caller sets `conversation.version = expectedVersion + 1`; false when the version moved), `list(ownerId, { limit? })`, `findByChannel`, `findByReference`, `remove`. Memory and Postgres stores are checked by `runChatStoreConformance` from `/testing`.
- **Events:** `turn_started`, `text` (full snapshot so far, not a delta), `tool`, `approval_required`, `turn_completed`, `turn_failed`, `error`. `ChatConversationView` never includes `resume`.
- **Web transport:** `POST` JSON `{ action: "send", ... }` or `{ action: "decide", ... }` streams SSE `data:` events (`text/event-stream`); `GET ?conversationId=` returns a snapshot, `GET` returns `{ conversations }`. Request abort and stream cancel abort the signal passed to `kit-ai`. CORS replies only to origins in `origins`, credentials included; JSON content type is required on POST.
- **Client:** `send`/`decide` return `{ status: completed | approval_required | failed | error, conversation?, turn?, approvals?, error? }` and take `{ signal?, onEvent? }`; HTTP errors become `status: "error"` with the server code; `get` returns null on 404. `createChatController` keeps `state` (`conversation`, `turns` by id/seq, `isStreaming`, `error`) and `cancel()` aborts and marks a working turn failed with `aborted`. React hooks subscribe with `useSyncExternalStore` and render nothing themselves.

## Pitfalls

- Never send or log `pending.resume`: it carries the prompt, messages and pending tool inputs.
- A retried message needs the same `reference`; never generate a new one inside a retry loop.
- One pending approval per conversation; decide before another send.
- A canceled/disconnected request is a failed turn (`errorCode: "aborted"` locally or the provider code on the server); a new message can follow.
- A `working` turn left by a crash is not history; the app should show/handle it as failed.
- The fake client's `resume` is a stub for UI tests; use a real `createChat` + fake provider for resume/approval server tests.
- AG-UI deltas come from growing snapshots; a replacement snapshot is not retracted.

## Testing

`/testing` exports `createMemoryChatStore`, `runChatStoreConformance(name, setup, { skip? })` and `createFakeChatClient({ script?, now?, onEvent? })` (`script(...)`, `failNext(error)`, `sent`, `decided`, `get`, `list`). Package tests use a real `createChatServer` with a fake model and a real in-memory store; `test:pg` runs the store conformance against Postgres.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-chat`

- `interface Chat<Context extends ToolContext`
- `interface ChatConversation`
- `interface ChatConversationSnapshot`
- `interface ChatConversationSummary`
- `interface ChatConversationView`: What a client may see of a conversation; the pending resume state stays on the server.
- `interface ChatDecideInput<Context extends ToolContext>`
- `interface ChatDecideRequest`
- `class ChatError extends Error`
- `interface ChatErrorBody`
- `type ChatErrorCode`
- `type ChatEvent`
- `interface ChatOptions<Output, Context extends ToolContext>`
- `interface ChatPending`
- `type ChatRequest`
- `type ChatResult`
- `interface ChatSendInput<Context extends ToolContext>`
- `interface ChatSendRequest`
- `interface ChatStore`
- `interface ChatToolRun`
- `interface ChatTurn`
- `type ChatTurnStatus`
- `const checkSaveVersion`
- `function conversationView(conversation: ChatConversation): ChatConversationView`
- `function createChat<Output, Context extends ToolContext`: Declares a conversation base around one assistant and its durable store.
- `function createMemoryChatStore(): ChatStore`: In-memory store for tests and development: same rules as Postgres, single process, lost on restart.
- `const DEFAULT_CHAT_PATH`
- `const isChatRequest`
- `function summaryOf(conversation: ChatConversation): ChatConversationSummary`

### `@tropicalhub/kit-chat/protocol`

- `interface ChatConversationSnapshot`
- `interface ChatConversationSummary`
- `interface ChatConversationView`: What a client may see of a conversation; the pending resume state stays on the server.
- `interface ChatDecideRequest`
- `interface ChatErrorBody`
- `type ChatErrorCode`
- `type ChatEvent`
- `type ChatRequest`
- `interface ChatSendRequest`
- `interface ChatToolRun`
- `interface ChatTurn`
- `type ChatTurnStatus`
- `const DEFAULT_CHAT_PATH`
- `const isChatRequest`

### `@tropicalhub/kit-chat/ag-ui`

- `interface AgUiEvent`
- `interface AgUiMapper`
- `function createAgUiMapper(options:`

### `@tropicalhub/kit-chat/client`

- `interface ChatClient`
- `interface ChatClientCallOptions`
- `interface ChatClientDecideInput`
- `class ChatClientError extends Error`
- `interface ChatClientOptions`
- `interface ChatClientResult`
- `interface ChatClientSendInput`
- `function createChatClient(options: ChatClientOptions): ChatClient`

### `@tropicalhub/kit-chat/controller`

- `function applyChatEvent(state: ChatControllerState, event: ChatEvent): ChatControllerState`
- `interface ChatController`
- `interface ChatControllerState`
- `function createChatController(client: ChatClient): ChatController`

### `@tropicalhub/kit-chat/server`

- `interface ChatIdentity<Context extends ToolContext>`
- `interface ChatServer`
- `interface ChatServerOptions<Context extends ToolContext>`
- `function createChatServer<Context extends ToolContext`

### `@tropicalhub/kit-chat/postgres`

- `function createPostgresChatStore(sql: SQL): ChatStore`

### `@tropicalhub/kit-chat/react`

- `function ChatProvider(props:`
- `function useChat(): UseChatResult`
- `function useChatController(): ChatController`
- `function useChatConversation(conversationId: string | null): UseChatResult`: Opens a conversation (or clears the state for a new one) and returns the same chat actions.
- `interface UseChatResult`

### `@tropicalhub/kit-chat/testing`

- `function createFakeChatClient(options: FakeChatClientOptions`
- `function createMemoryChatStore(): ChatStore`: In-memory store for tests and development: same rules as Postgres, single process, lost on restart.
- `interface FakeChatClient extends ChatClient`
- `interface FakeChatClientOptions`
- `interface FakeChatScript`
- `function runChatStoreConformance(`: The rules every chat store must keep.

<!-- exports:end -->
