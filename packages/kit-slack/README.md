# @tropicalhub/kit-slack

Slack for server code that listens and answers on behalf of people. Each person connects their own Slack account in one or more workspaces and chooses what is heard. Nothing in this package knows about tickets, customers or AI: it gives a connection, a stream of messages with an audience, reads, writes, a fake Slack and AI tools.

```ts
import {
  createSlack,
  createMemoryConnectionStore,
  createMemoryJournal,
  createMemoryStateStore,
} from "@tropicalhub/kit-slack";

const slack = createSlack({
  apps: [{ appId: "A0APP1", teamId: "T0TEAM1", clientId, clientSecret, appToken, signingSecret }],
  store: createMemoryConnectionStore(), // implement `ConnectionStore` on your database in production
  states: createMemoryStateStore(),
  journal: createMemoryJournal(), // implement `DeliveryJournal` on your database in production
});

// 1. A person connects (the redirect URI must be HTTPS).
const { url, state } = await slack.oauth.authorizeUrl({
  appId: "A0APP1",
  ownerId: "person-1",
  capabilities: ["public_channels", "private_channels", "direct_messages", "people", "send"],
  redirectUri: "https://example.com/slack/callback",
});
// ...send the person to `url`; on the callback:
const { connection, scopeCheck } = await slack.oauth.complete({
  appId: "A0APP1",
  code,
  state,
  ownerId: "person-1",
  redirectUri,
});

// 2. The person chooses what is heard. The default is nothing.
await slack.connections.setListening(connection.id, "person-1", {
  kinds: ["private_channel", "im"],
  channels: ["G0PROJECT"],
});

// 3. Listen. Delivery is at least once: deduplicate on `deliveryId`.
await slack.listen({
  onMessage: async (message) => {
    // message.visibleTo: the connections that may see it. message.identity: {channelId, ts}.
  },
  onGap: ({ appId }) => {
    /* run a backfill of what is listened to */
  },
  onUndelivered: ({ identity }) => {
    /* acknowledged, then not delivered (any failure, a restart, an overload): backfill identity.channelId */
  },
  onAccessChanged: (change) => {
    /* somebody may no longer see a conversation: ask slack.recheckAudience */
  },
});

// 4. Read and answer as the person.
const session = await slack.session(connection.id, "person-1");
const read = await session.read("G0PROJECT", { marker });
await session.send({ channel: "G0PROJECT", text: mrkdwn`got it, ${hostileText}` });
```

## Who may see a message (privacy)

A person never receives, even indirectly, a DM, group DM or private channel they are not in, even when another person in the same workspace connected an account to the same app. The app acts only as the people who connected: there is no bot user, no bot token and no read that is not a person's.

- Slack sends one event per app, and the `authorizations` of the envelope describe one installation. The kit therefore asks `apps.event.authorizations.list` (app token, `authorizations:read`, the event's `event_context`) for everybody who can see the event, reads it to the last page, and matches each entry to a connection by the exact triple app, workspace and Slack user. The next page is read from `response_metadata.next_cursor` or `cursor_next`. Bots never map to a person. The list is never cached between events.
- Anything that leaves the audience in doubt delivers to nobody and logs a fixed reason, never the text: no `event_context`, a failed or rate-limited page, too many pages, a repeated cursor, a continuation under a name the kit does not know or `has_more` with nowhere to go, a person named without a user id, a page of 100 entries or more that names no continuation (the page size is not documented, so a page that big is not taken for the end), a direct-message peer that cannot be read.
- For a private channel, a DM or a group DM the list is not enough: each person it names is also asked, with their own token, whether they are in the conversation (`conversations.info`), and what cannot be confirmed is not delivered. Between the decision and the delivery each connection is read again and the whole listening is judged again (status, kinds, channels, exclusions, scope and direct peers against who is in the conversation), so a pause or a new choice made meanwhile counts.
- Events about one message are handled in the order they arrived, and a creation or an edit that arrives after the deletion, or an edit older than the one already delivered, is dropped (in memory, bounded; it does not survive a restart). `eventTs` and `message.editedTs` are exposed so the project can order what it stores.
- A connection hears only what its owner declared (`setListening`): kinds, channels, excluded channels, direct-message peers. The default is nothing. What is outside is dropped before it becomes project data. Paused, revoked or `needs_reauth` connections hear nothing. A kind whose scope the token lacks hears nothing.
- **The owner's decision binds every read, not only delivery.** A paused connection reads nothing; a conversation outside the listening (kind, channels, exclusions, direct peers) is not read: `session.read`, `thread`, `around`, `conversation`, `members`, `permalink`, `download` (judged against the conversation the file's message was read in, which the file carries as `channelId`; a file with none is not downloaded), `findOwnMessage`, the names of channels in `resolveText`, and the AI tools all answer `forbidden`. A session judges the connection as stored when the call starts and again after Slack answered about the conversation; a read that is already paging when the owner pauses finishes the pages it started. There is no option to read anyway and no "administrator" read. Sending, reacting and uploading are not reads and are not limited by the listening. Reading a conversation costs one `conversations.info` more.
- Every read uses the token of the person who asks, never another person's. Reads return `visibleTo: [thatConnection]`. A session is given only to the owner of the connection. Every method that takes a connection id also takes the owner (`connections.get/setListening/pause/resume/checkScopes`, `oauth.disconnect`, `session`), and a connection of somebody else answers `not_found` exactly like one that does not exist (`disconnect` included). The AI tools take the connection from the principal of the call, never from the model's input.
- A pause is the owner's and outlives a token that died: it is not turned into `needs_reauth`. Connecting again keeps the pause and the listening of a connection; only one that had stopped working (`needs_reauth`) starts hearing again.
- Losing access is an event: `member_left_channel`, `channel_left`, `group_left`, `channel_converted_to_private`, archives and deletions reach `onAccessChanged` (with who left, when the event says), and `channel_id_changed` makes the kit follow the new id in `listening.channels` and `listening.excludeChannels`. `slack.recheckAudience({ appId, channelId })` asks every connection of the app, with its own token and its listening, who can still see the conversation (`canSee`, `cannotSee`, `unknown`). The names of these events are from the documentation and are not confirmed against a real workspace.
- `tokens_revoked` is checked with `auth.test` before a connection is forgotten (a token that still works keeps it; one that cannot be checked is set to `needs_reauth`, nothing is deleted on an unchecked word); `app_uninstalled` that names no workspace is ignored. Logs carry the app, the workspace and the event id: never a conversation, a message or a text.
- Two changes to one connection never undo each other: `ConnectionStore.put(connection, expectedVersion)` is a compare-and-swap, and a removal (a revocation) always wins and is never undone by a write in flight. Run `runConnectionStoreConformance` (from `@tropicalhub/kit-slack/conformance`, Bun's test runner) against your own store.
- Ids are validated before they are sent (one id, never `"U1,U2"`), `chat.update` sends `parse: none`, and an empty client secret, app token, client id or signing secret fails at `createSlack`; `verifySlackRequest` never accepts an empty secret.
- Identity: `identity: { channelId, ts }` names a message inside one workspace. Whether the same shared-channel message has the same pair when it reaches two apps in two workspaces is not confirmed by the documentation, so do not merge copies across workspaces on it. `isExternallyShared` tells whether the channel is shared outside the workspace.

The privacy tests (`src/privacy.test.ts`, `src/hardening-privacy.test.ts`) use two people and two workspaces, and each guard has a test that fails when the guard is removed.

What the guarantee does not cover, on purpose: a copy the project already stored keeps the `visibleTo` of the moment it arrived, so when `onAccessChanged` fires, recheck and remove or restrict copies; and what only a real workspace proves (see the end of this file).

## Connection

OAuth v2 with user scopes, one internal app per workspace, several apps at once. `authorizeUrl` makes a random single-use state (10 minutes, bound to the person). `complete` refuses a state used twice or by someone else, another workspace, an org-wide (Enterprise) install, a mismatch with `auth.test`, and an account already connected by another person. Token rotation is supported: refresh is single-flight in a process and a compare-and-swap on a version across processes, and a process that loses the race uses the tokens of the winner; a refresh Slack refuses with nothing newer stored marks the connection `needs_reauth`. `oauth.disconnect` revokes the tokens at Slack and forgets the connection.

`redirectUri` must be HTTPS (a tunnel in development). An app that is not distributed fails in another workspace with `invalid_team_for_non_distributed_app`; the kit answers `not_distributed` with what to do. Slack documents OAuth as the way an app acts on behalf of other users, which is what each person's connection is.

New scopes need a new authorization, and scopes are additive. `connections.checkScopes(id, ownerId, capabilities)` reads the scopes of that connection's token and says in words what is missing.

| Capability              | User scopes                         | User event         |
| ----------------------- | ----------------------------------- | ------------------ |
| `public_channels`       | `channels:history`, `channels:read` | `message.channels` |
| `private_channels`      | `groups:history`, `groups:read`     | `message.groups`   |
| `direct_messages`       | `im:history`, `im:read`             | `message.im`       |
| `group_direct_messages` | `mpim:history`, `mpim:read`         | `message.mpim`     |
| `people`                | `users:read`                        |                    |
| `people_email`          | `users:read`, `users:read.email`    |                    |
| `send`                  | `chat:write`                        |                    |
| `send_direct`           | `im:write`, `mpim:write`            |                    |
| `react`                 | `reactions:write`                   |                    |
| `files_read`            | `files:read`                        |                    |
| `files_write`           | `files:write`                       |                    |

The app-level token needs `connections:write` (Socket Mode) and `authorizations:read`. `createAppManifest(...)` builds the app manifest: the scopes and events of the capabilities, the events that tell when access to a conversation changes, and always the two lifecycle events (`tokens_revoked`, `app_uninstalled`).

## Listening

`slack.listen` opens Socket Mode for each app. An envelope is acknowledged **after** the project's journal holds its identity (app, workspace, channel, `ts`, event id: never the text) and not before, so what is not accepted comes again from Slack. Then it is delivered with a bounded `concurrency` (default 16) and a bounded queue (`queueMax`, default 1000): beyond it envelopes are not acknowledged and Slack sends them again, and the whole overload is reported as one gap through `onGap`. A handler that takes longer than `handlerTimeoutMs` (30 s) fails its attempt; after `deliveryAttempts` (3) it is reported to `onDeliveryFailed` and, with every other failure after the acknowledgement (the store, the list of who can see it, a restart, an overload), to `onUndelivered` with the identity: backfill that conversation. The journal entry is removed once the project was told. What a previous run left in the journal is reported as `restart` at the next `listen`. A conversation nobody here listens to is not written to the journal. Events about access and lifecycle are applied before they are acknowledged, so a failure makes Slack send them again. Use one journal per running process (or never run two processes on one journal at the same time): a starting process reports every entry it finds as `restart`. The default journal lives in memory and survives nothing: in production give `journal` (a `DeliveryJournal`) on your database, or a crash after the acknowledgement loses the message without a trace.

`listen` returns after the first attempt to connect (a network that is down at boot keeps being retried in the background, reported through `status()`). `stop({ timeoutMs })` stops the sockets, waits for the work in hand up to the deadline and returns `{ unfinished }` (what is left stays in the journal). A socket that was still opening when `stop` came is closed. After a start the first connection reports a gap since the last frame of the previous run (the journal keeps it, written at most every 30 s and at `stop`); with no record there is no gap to report. Reconnection uses backoff with jitter and honors Retry-After; `warning` and `refresh_requested` open the new connection before closing the old one (once per connection, however many frames come); any other disconnect reason closes the connection and reconnects; `link_disabled` and a refusal that cannot change (`invalid_auth`, `token_revoked`, `user_removed_from_team`, ...) are fatal (`onFatal`). A connection that receives no frame and no ping for `silenceTimeoutMs` (30 s, the wait of the official SDK for a server ping) is replaced, and the gap starts at its last frame. The ping is observed in Bun (the `ping` event) and in Node 24 or later (the `undici:websocket:ping` diagnostics channel); on a runtime where neither is observable a quiet socket is not judged. Delivery is at least once with a stable `deliveryId`; edits and deletes are delivered (`change`), and a delete whose audience cannot be known is passed on as an identity only (`audienceKnown: false`) while an edit fails closed.

For HTTP, `slack.listen({ socket: false, onMessage, ... })` configures the same listener without opening Socket Mode. Verify the request (`verifySlackRequest` checks `v0` signatures, 5-minute tolerance, constant time, and refuses an empty secret; `urlVerificationChallenge` reads the challenge), then answer 200 only when `await slack.listener.accept(appId, payload)` is true; false means "not taken" (a journal that failed, a full queue, nothing listening yet) and an error status makes Slack send it again. `slack.listener.receive` processes one payload to the end, with no journal, for tests.

## Backfill and context

`session.read(channel, { marker })` reads the conversation from the marker to the end: every page, newest-first pages put back in order, `Retry-After` honored. It says whether it came whole: `complete`, and `cuts` with a reason (`plan_limit` from `is_limited`, `permission`, `rate_limited` with `retryAfterMs`, `unavailable` (also for an answer that is not Slack's and for any other failure in the middle of a read: what was read until then is returned, with the marker pointing at where it stopped), `page_cap`, `thread_cap`). The marker moves only over a range that was read whole. Never cut in silence.

Replies: every top-level message the kit reads is tracked, with or without replies yet, and checked on the next reads while its last activity is within `threadWindowMs` (default 14 days) of the newest message read, by Slack's timestamps and never the local clock. `threads.windowMs` says the window: a reply to a message older than that is not found by a read. `trackThread` adds a parent the kit has not read. **Edits and deletions of messages already read are not covered by a read** (`editsAndDeletions: "not_covered"`): a project that must see them keeps listening to the events.

`session.thread`, `session.around`, `session.conversation` (external or shared, optional guest check that answers `"unknown"` when it cannot know), `session.person`, `session.resolveText` (mentions and links), `session.permalink`, `session.download` (authenticated, redirects followed by hand to a Slack host on the default https port, token only to the first host, size limit on every path). All of them obey the listening (see privacy).

## Sending

`send`, `sendDirect`, `edit`, `remove`, `react`, `upload` act as the person. Text built with the `mrkdwn` tag is escaped (`&`, `<`, `>`); mention helpers are in `slackText`. Text over 40,000 characters (counted as characters, for a post and for an edit alike) is refused instead of being cut by Slack; Slack recommends staying under 4,000 and the kit does not split a message. A write is repeated only after a 429 (waiting `Retry-After`, or longer each time when there is none). A timeout, a network failure, a 5xx, `internal_error` or a 200 that is not Slack's answer is `unknown_outcome` (Slack documents no idempotency parameter for `chat.postMessage`): read before sending again with `session.findOwnMessage`, which looks page by page for the same text from this person after a time, with a margin for clocks that disagree, and answers `{ status: "found", messages }` or `{ status: "unknown", reason }`. It never answers "not sent": the text may have been changed, be older than the window or be beyond what the history shows, and sending again is the person's decision. Uploads use `files.getUploadURLExternal`, the bytes, `files.completeUploadExternal`; the last step is a write, and its `unknown_outcome` carries `fileId`.

## AI tools

`@tropicalhub/kit-slack/tools` exports `createSlackReadTools(slack)` and `createSlackWriteTools(slack)` in the `@tropicalhub/kit-tools` format, reads apart from writes, always bound to the connection of whoever asks (`context.principal`). Give an assistant the read tools without the write tools when it must not answer in Slack.

## Testing

`createFakeSlack` and `createTestWorld` (from `@tropicalhub/kit-slack/testing`, loads in Bun and in Node) are an in-memory Slack: several workspaces and people, DMs and private channels, a dropped, muted or redelivered connection, a lost, repeated or out-of-order event, an event of somebody leaving or a channel changing id, a 429 with and without Retry-After, a lost answer, an answer that is not JSON, a clock that disagrees with Slack's, the list of who can see an event continued under either name. `@tropicalhub/kit-slack/conformance` (needs Bun's test runner) has `runSlackConformance(name, setup)`, the suite run on the fake and on the client, and `runConnectionStoreConformance(name, makeStore)` for your `ConnectionStore`.

## Not confirmed in the documentation

What only a real workspace proves; the kit assumes the safe side and none of it is tested against Slack:

- That user events (`message.channels`, `message.groups`, `message.im`, `message.mpim`) arrive over Socket Mode for the people who authorized the app, and that Socket Mode serves a distributed app in many workspaces.
- Whether `tokens_revoked` and `app_uninstalled` are subscribed under `bot_events` or `user_events` (the manifest puts them under `user_events`, since the app has no bot), and the exact names and payloads of the events that tell somebody lost access.
- The continuation field of `apps.event.authorizations.list` (the kit reads `response_metadata.next_cursor` and `cursor_next`, and treats any other continuation, or a full page with none, as an incomplete list).
- That when several people listen to one public channel the list names each of them.
- The acknowledgement deadline of Socket Mode, the details of redelivery, and how often Slack pings a socket (the watchdog assumes the 30 seconds of the official SDK; change `silenceTimeoutMs` if a real workspace shows otherwise).
- That a message of a channel shared between two workspaces has the same `ts` in both.

Socket Mode apps are not allowed in the public Marketplace; use one internal app per workspace (internal apps are also exempt from the reduced `conversations.history` limits of unlisted commercial apps).

## Not in this version

Slash commands, modals and interactivity, `app_mention`, PKCE, Enterprise org installs, a bot user (neither to listen nor to send), splitting a long message, following edits and deletions in a backfill, and any call that is not documented.
