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
  onMessage: async (message, { signal, attempt }) => {
    // message.visibleTo: the connections that may see it. message.identity: {channelId, ts}.
    // `signal` is aborted when this attempt ran out of time: stop working. `message.deliveryId` is the same in every attempt.
  },
  onGap: ({ appId }) => {
    /* run a backfill of what is listened to */
  },
  onUndelivered: ({ identity, connectionIds, change }) => {
    /* acknowledged, then not delivered (any failure, a process that is gone, an overload): backfill identity.channelId,
       or, when identity is null, what connectionIds listen to. `change` says a message, an edit or a deletion. */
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

- **A public channel:** Slack sends one event per app, and the `authorizations` of the envelope describe one installation. The kit therefore asks `apps.event.authorizations.list` (app token, `authorizations:read`, the event's `event_context`) for everybody who can see the event, reads it to the last page, and matches each entry to a connection by the exact triple app, workspace and Slack user (it is what keeps a guest who is in none of the channel from receiving it). The next page is read from `response_metadata.next_cursor` or `cursor_next`. Bots never map to a person. The list is never cached between events. A private channel, a DM and a group DM do not use it: Slack's list may be wider than who is in the conversation.
- Anything that leaves the audience in doubt delivers to nobody and logs a fixed reason, never the text: no `event_context`, a failed or rate-limited page, too many pages, a repeated cursor, a continuation under a name the kit does not know or `has_more` with nowhere to go, a person named without a user id, a page of 100 entries or more that names no continuation (the page size is not documented, so a page that big is not taken for the end), an event with no `channel_type`, the members of a private conversation that could not be read.
- **A private channel, a DM or a group DM: who is in it is read from Slack when the message is decided, and never remembered.** The kit calls `conversations.members` (the scopes of `conversations.info`, 200 members a page, to the last page) with the token of ONE connected person who listens to it: the person the first entry of the event's `authorizations` names, when it is a connection that listens (only to say whom to ask first: it is never believed), then the other connections that listen. A person who is refused, or who is not in the list, hands the question to the next. Then each connection that listens is matched by the exact triple app, workspace and Slack user, and a direct chat is heard only when every other member of that same list is a person the connection allows (the peer of a DM is the other member). Anything else is "not known" and nobody receives the message: a list that is not whole (a repeated cursor, too many pages, no `members`), a failure that is not about the person (Slack down, a limit), or nobody able to read it. The project is then told by connection id, without the conversation, with reason `membership_unverified`. Between the decision and the delivery each connection is read again from the store and the whole listening is judged again (status, kinds, channels, exclusions, scope and direct peers against that list), and a delivery tried again reads who is in the conversation again, so a pause, a new choice or a leave that comes meanwhile counts. Only a person who excluded channels is asked about the conversation itself (`conversations.info`, for its names), and only once they are known to be in it.
- **The owner's decision binds every read, not only delivery.** A paused connection reads nothing; a conversation outside the listening (kind, channels, exclusions, direct peers) is not read: `session.read`, `thread`, `around`, `conversation`, `members`, `permalink`, `download`, `findOwnMessage`, `latestTs`, the names of channels in `resolveText`, and the AI tools all answer `forbidden`. A paused or excluded conversation is refused before Slack is asked anything. A read judges the connection as stored before **every** call it makes to Slack (each page) and once more before it returns: a pause or a new listening that arrives in the middle ends the read with nothing returned and no further page asked. There is no option to read anyway and no "administrator" read. Sending, reacting and uploading are not reads and are not limited by the listening. Reading a conversation costs one `conversations.info` more and, for a private channel, a DM or a group DM, its member list: the same rule as a delivery decides whether the person is in it.
- **A file is judged by what Slack says of it.** `session.download(fileId)` (or a reference: only its `id` is used) asks `files.info` with the person's own token, takes the conversations Slack lists the file in for that person, and downloads only when one of them is readable by this connection. A channel, a URL or a host declared by the caller is never believed: the address comes from Slack's answer and must be a Slack file host on the default https port with no embedded login. The owner's decision is judged again after the bytes arrive: a pause or a new choice made meanwhile hands nothing over.
- **Losing access is told for every connection of the person, whatever its status or listening**, and only to its owner: `onAccessChanged` carries `affected: [{ connectionId, ownerId }]` (null when the event names no person: then everybody who heard the conversation may have lost it, so call `recheckAudience`). A paused connection is told too, because this is how the project withdraws a copy it holds: a paused connection that left must not show its old copy when resumed, so remove it from the project's copy. Events: `member_left_channel`, `channel_left`, `group_left`, `channel_converted_to_private`, archives and deletions. `channel_id_changed` makes the kit follow the new id in `listening.channels` and `listening.excludeChannels` (it is subscribed in the manifest for every capability that can have an excluded or chosen channel). `slack.recheckAudience({ appId, channelId })` asks every connection of the app, with its own token and its listening judged **before** Slack is asked, who can still see the conversation (`canSee`, `cannotSee`, `unknown`), and reads who is in a private conversation now, like a delivery.
- **A private conversation nobody confirmed is not named to the project's backfill code.** From the moment an envelope is acknowledged until the decision on it, the journal (your own storage, never shown to a person) holds the identity of the conversation and the ids of the connections whose cheap rules (kind, channel, status) say they listen to it: recovery after a crash needs both, and the entry is deleted after the decision. What the kit hands to `onUndelivered` carries the identity of a private conversation only when somebody who still listens to it (not paused, not excluded) is confirmed to be in it with their own token; otherwise `identity` is `null` and `connectionIds` are the connections to backfill for, or nothing is said. A person who is not in the conversation, or who paused or excluded it, is never listed in `connectionIds`. One exception by design: a deletion whose audience cannot be known does not reach `onMessage`; it reaches `onDeletionWithoutAudience({ appId, teamId, identity })`, and only when at least one connection of the workspace listens to that kind and channel. Use it to remove a copy the project already holds, never to show or store it; the project does see the identity of that conversation. A callback that fails leaves the journal entry for the next upkeep.
- **A channel excluded by its id that changed without an event** is still recognized: when the owner excludes a channel the kit also records its name (and the names Slack gives it), and a conversation whose name matches is excluded whatever its id. What remains: if the names could not be read when the exclusion was declared, the exclusion is by id only and an id swap without its event lets the channel through. Prefer a `channels` list (an allow-list) when that matters: a new id is then not heard.
- **Cost.** A message in a private conversation costs one read of its members (one more page for every 200 members) and no read of the conversation itself, whoever listens: with 31 connected people all listening and two active private channels, one `conversations.members` per message, no `conversations.info` and no authorization list. Nothing is kept between messages, so there is no time to configure and a clock that moves changes nothing. `conversations.members` is Tier 4 (100 or more a minute for each method, workspace and app): a channel of thousands of members costs a page for every 200 on every message.
- Identity: `identity: { channelId, ts }` names a message inside one workspace. Whether the same shared-channel message has the same pair when it reaches two apps in two workspaces is not confirmed by the documentation, so do not merge copies across workspaces on it. `isExternallyShared` tells whether the channel is shared outside the workspace.
- Events about one message are handled in the order they arrived, and a creation or an edit that arrives after the deletion, or an edit older than the one already delivered, is dropped (in memory, bounded; it does not survive a restart). `eventTs` and `message.editedTs` are exposed so the project can order what it stores.
- Ids are validated before they are sent (one id, never `"U1,U2"`), `chat.update` sends `parse: none`, and an empty client secret, app token, client id or signing secret fails at `createSlack`; `verifySlackRequest` never accepts an empty secret. An owner or principal that is empty or only whitespace is refused on every entry: it names no person, and answers like a connection that does not exist.
- Two changes to one connection (a pause, a new listening, a revocation) never undo each other: the store writes only from the version it holds, a removed connection never comes back and its versions are never reused, and writers that collide wait a short, growing, random time. Run `runConnectionStoreConformance` on your store.

The privacy tests (`src/privacy.test.ts`, `src/hardening-privacy.test.ts`, `src/privacy-rules.test.ts`) use two people and two workspaces. The guards of this section and of the delivery and reliability sections were checked one by one by removing each from a copy of the code and running the suite (261 removals; a guard written twice on purpose, such as the check of the cheap part of the listening before Slack is asked and the check after, is removed in both places at once). Every removal that changes what a person can see or what the project is told makes a test fail; the few that do not (a blank key that cannot equal a connection id, an error already caught that gives the same answer, a memory with a lifetime of zero, a comparison of signatures that differs only in timing) change no behavior. That is a check made at the time of writing, not a promise about code that changes afterwards.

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

The app-level token needs `connections:write` (Socket Mode) and, to hear public channels, `authorizations:read`. `createAppManifest(...)` builds the app manifest: the scopes and events of the capabilities, the events that tell when access to a conversation changes, and always the two lifecycle events (`tokens_revoked`, `app_uninstalled`).

## Listening

`slack.listen` opens Socket Mode for each app. An envelope is acknowledged **after** the project's journal holds its identity (app, workspace, channel, `ts`, event id, whether it was a message, an edit or a deletion, the connections that listen to it, the process handling it and its lease: never the text) and not before, so what is not accepted comes again from Slack. A call to the journal, to the connection store or to the dedupe store has a deadline (`journalTimeoutMs`, 5 s), and one that throws at once is a failure like one that rejects: a `record` that is slow or down leaves the envelope unacknowledged and keeps no place in the queue; a `settle` that is slow or down never holds a concurrency slot (the entry is settled again at the next upkeep). Then the message is delivered with a bounded `concurrency` (default 16) and a bounded queue (`queueMax`, default 1000): beyond it envelopes are not acknowledged and Slack sends them again, and the whole overload is reported as one gap through `onGap`.

**Two processes on one journal is a normal case** (a deploy overlaps the old and the new). Each entry belongs to one process (`instance`) for as long as its lease (`journalLeaseMs`, 30 s) holds, and that process renews it while it works. Any live process takes over, at a regular interval (`maintainEveryMs`, a third of the lease) and when it starts, the entries whose lease ended, reports them through `onUndelivered` with reason `recovered`, and settles them: the new process does not report what the old one still handles. A process that stops cleanly (`stop`) gives back what it did not finish, so the other takes it at once; one that dies or hangs loses its entries when its lease ends. A process whose journal calls fail keeps what it is handling and does not report it as lost. Implement `DeliveryJournal` on your database and run `runDeliveryJournalConformance`; a journal on a database must hand an expired entry to exactly one process. A lease is compared with each process's own clock: keep the clocks of the processes within a few seconds of each other (the lease must be much longer than their difference), or a process with a clock ahead takes over what is alive; the worst case is a notice that comes twice. Renewing the lease runs on its own timer, so a long upkeep never lets what is in hand expire, and a record that lands after its deadline is taken off the journal again when it lands.

A handler (`onMessage`) is given an `AbortSignal` and the attempt number. One that takes longer than `handlerTimeoutMs` (30 s) fails its attempt and its signal is aborted; the next attempt (the same `deliveryId`, up to `deliveryAttempts`, default 3) **starts only after the first one ended and after the audience was judged again** (a person who paused or excluded the conversation meanwhile is not handed the message, and when nobody is left it is not delivered), and a handler that does not end within `handlerAbortGraceMs` (5 s) is given up (reported to `onDeliveryFailed` and `onUndelivered`) and keeps its place against `concurrency`, and the keys of its delivery against a repeat from Slack, for as long as it runs: a handler that never ends can therefore hold a slot for good, so honour the signal. The kit cannot stop code that does not stop. Every callback of the project (`onDeliveryFailed`, `onUndelivered`, `onAccessChanged`, `onDeletionWithoutAudience`, `onConnectionLost`, `onGap`, `onFatal`) may return a promise: it is awaited with `callbackTimeoutMs` (10 s), and a rejection or a silence is a failure that is logged, never a crash. A failed `onUndelivered` leaves the journal entry for the next upkeep; a failed `onConnectionLost` or `onAccessChanged` keeps the connection and the event is not acknowledged, so Slack sends it again.

`onUndelivered` carries `change` (a new message, an edit or a deletion: an edit or a deletion is not found by reading the conversation again, so backfill by the events or by the project's copy), the `identity` (null when no listener was confirmed in a private conversation), `connectionIds` and a reason (`error`, `recovered`, or why the audience could not be decided: `visibility_unknown`, `kind_unknown`, `membership_unverified`; `no_authorization_matches` for a public channel that somebody listens to and the list did not name). A conversation nobody here listens to is not written to the journal. Events about access and lifecycle are applied before they are acknowledged, so a failure makes Slack send them again. The default journal lives in memory and survives nothing: in production give `journal` on your database, or a crash after the acknowledgement loses the message without a trace.

`listen` returns after the first attempt to connect (a network that is down at boot keeps being retried in the background, reported through `status()`). `stop({ timeoutMs })` stops the sockets, waits for the work in hand up to the deadline, gives the journal back what it did not finish and returns `{ unfinished }`. A socket that was still opening when `stop` came is closed. After a start the first connection reports a gap since the last frame of the previous run (the journal keeps it, written at most every 30 s and at `stop`); when the record cannot be read the gap is reported with `from: null` (no start known: backfill as far back as needed) rather than lost, and with no record at all there is no gap to report. Reconnection uses backoff with jitter and honors Retry-After; `warning` and `refresh_requested` open the new connection before closing the old one (once per connection, however many frames come); any other disconnect reason closes the connection and reconnects; `link_disabled` and a refusal that cannot change (`invalid_auth`, `token_revoked`, `user_removed_from_team`, ...) are fatal (`onFatal`). A connection that receives no frame and no ping for `silenceTimeoutMs` (30 s, the wait of the official SDK for a server ping) is replaced, and the gap starts at its last frame. The ping is observed in Bun (the `ping` event) and in Node 24 or later (the `undici:websocket:ping` diagnostics channel); on a runtime where neither is observable a quiet socket is not judged. Delivery is at least once with a stable `deliveryId`; edits and deletes are delivered (`change`), and a delete whose audience cannot be known goes to `onDeletionWithoutAudience` as an identity only while an edit fails closed.

For HTTP, `slack.listen({ socket: false, onMessage, ... })` configures the same listener without opening Socket Mode. Verify the request with `await slack.verifyRequest(appId, { body, signature, timestamp })`: it checks the `v0` signature (5-minute tolerance, constant time, never an empty secret) with the secret **of that app**, and refuses a payload whose `api_app_id` is another app (`wrong_app`); on success it returns the parsed `payload` and the `appId` to use. (`verifySlackRequest(request, secret)` stays for a project that holds its own secrets, but then it is the project that binds the app to the secret.) `urlVerificationChallenge` reads the challenge. Answer 200 only when `await slack.listener.accept(appId, payload)` is true; false means "not taken" (a journal that failed or answered too late, **a full queue**, nothing listening yet): answer a 5xx so Slack sends the event again; Slack's retries are limited, so a queue that stays full ends in lost events, which is why `queueMax` and `concurrency` are for you to size to your traffic. `slack.listener.receive` processes one payload to the end, with no journal, for tests.

## Backfill and context

`session.read(channel, { marker })` reads the conversation from the marker to the end: every page, newest-first pages put back in order, `Retry-After` honored. It says whether it came whole: `complete`, and `cuts` with a reason (`plan_limit` from `is_limited`, `permission`, `rate_limited` with `retryAfterMs`, `unavailable` (also for an answer that is not Slack's and for any other failure in the middle of a read: what was read until then is returned, with the marker pointing at where it stopped), `page_cap`, `thread_cap`, `call_cap`). The marker moves only over a range that was read whole. Never cut in silence. A read has a ceiling of calls to Slack (`maxCalls`, default 150, history and threads together): past it the read stops and says how many threads it did not check.

Replies: every top-level message the kit reads is tracked, with or without replies yet, and checked on the next reads, in turn (the threads a read did not reach come first in the next one, kept in `marker.threadQueue`, so none is starved by the more active ones), while its last activity is within `threadWindowMs` (default 14 days) of the newest message read, by Slack's timestamps and never the local clock. `threads.windowMs` says the window: a reply to a message older than that is not found by a read. `trackThread` adds a parent the kit has not read. **Edits and deletions of messages already read are not covered by a read** (`editsAndDeletions: "not_covered"`): a project that must see them keeps listening to the events.

`session.thread`, `session.around`, `session.conversation` (external or shared, optional guest check that answers `"unknown"` when it cannot know), `session.person`, `session.resolveText` (mentions and links), `session.permalink`, `session.download` (judged by what Slack says of the file, see privacy; authenticated, redirects followed by hand to a Slack host on the default https port, token only to the first host, size limit on every path). All of them obey the listening (see privacy).

## Sending

`send`, `sendDirect`, `edit`, `remove`, `react`, `upload` act as the person. Text built with the `mrkdwn` tag is escaped (`&`, `<`, `>`); mention helpers are in `slackText`. Text over 4,000 characters (counted as characters, for a post and for an edit alike) is refused with a clear error **before** Slack is called: Slack splits a longer post into several messages (and cuts what passes 40,000) and refuses a longer update with `msg_too_long`. `splitText(text, { max })` divides a text into pieces that fit and give the text back, at a paragraph, a line or a space, and never inside a `<...>` token; sending the pieces is the project's choice. If a response brings `split_message_timestamps` anyway, `Sent.timestamps` lists every message, in the order sent, ending with `ts`. A write is repeated only after a 429 (waiting `Retry-After`, or longer each time when there is none). A timeout, a network failure, a 5xx, `internal_error` or a 200 that is not Slack's answer is `unknown_outcome` (Slack documents no idempotency parameter for `chat.postMessage`): read **before** sending the newest ts of the conversation with `session.latestTs({ channel, threadTs? })` and, when the outcome is unknown, `session.findOwnMessage({ channel, text, afterTs })` looks page by page for the same text from this person that Slack dated after that ts, so an earlier identical message is never taken for this send. It answers `{ status: "found", messages }` (look at all of them: two identical sends at the same time cannot be told apart) or `{ status: "unknown", reason }`. It never answers "not sent": the text may have been changed or be beyond what the history shows, and sending again is the person's decision. `latestTs` and `findOwnMessage` are reads, so the owner's listening binds them: for a conversation the connection does not listen to (or while it is paused) they answer `forbidden`, and an uncertain send there **cannot be settled by the kit**: do not send it again on your own, and ask the person. Whether such a send may be looked for in a conversation outside the listening is a decision for the client. Uploads use `files.getUploadURLExternal`, the bytes, `files.completeUploadExternal`; the last step is a write, and its `unknown_outcome` carries `fileId`.

## AI tools

`@tropicalhub/kit-slack/tools` exports `createSlackReadTools(slack)` and `createSlackWriteTools(slack)` in the `@tropicalhub/kit-tools` format, reads apart from writes, always bound to the connection of whoever asks (`context.principal`). Give an assistant the read tools without the write tools when it must not answer in Slack.

## Testing

`createFakeSlack` and `createTestWorld` (from `@tropicalhub/kit-slack/testing`, loads in Bun and in Node) are an in-memory Slack: several workspaces and people, DMs and private channels, a dropped, muted or redelivered connection, a lost, repeated or out-of-order event, an event of somebody leaving or a channel changing id, a 429 with and without Retry-After, a lost answer, an answer that is not JSON, a clock that disagrees with Slack's, the list of who can see an event continued under either name. `@tropicalhub/kit-slack/conformance` (needs Bun's test runner) has `runSlackConformance(name, setup)`, the suite run on the fake and on the client, and `runConnectionStoreConformance(name, makeStore)` for your `ConnectionStore` and `runDeliveryJournalConformance(name, makeJournal)` for your `DeliveryJournal`. The fake splits a post over 4,000 characters (`split_message_timestamps`), refuses an update over 4,000 (`msg_too_long`), and answers `files.info` with what the asking token may see.

## Not confirmed in the documentation

What only a real workspace proves; the kit assumes the safe side and none of it is tested against Slack:

- That user events (`message.channels`, `message.groups`, `message.im`, `message.mpim`) arrive over Socket Mode for the people who authorized the app, and that Socket Mode serves a distributed app in many workspaces.
- Whether `tokens_revoked` and `app_uninstalled` are subscribed under `bot_events` or `user_events` (the manifest puts them under `user_events`, since the app has no bot), and the exact names and payloads of the events that tell somebody lost access.
- The continuation field of `apps.event.authorizations.list` (the kit reads `response_metadata.next_cursor` and `cursor_next`, and treats any other continuation, or a full page with none, as an incomplete list).
- That when several people listen to one public channel the list names each of them.
- The acknowledgement deadline of Socket Mode, the details of redelivery, and how often Slack pings a socket (the watchdog assumes the 30 seconds of the official SDK; change `silenceTimeoutMs` if a real workspace shows otherwise).
- That a message of a channel shared between two workspaces has the same `ts` in both.
- That `files.info` lists, for the asking token, only the conversations that person can see (the kit also judges each one against the person's own access, but relies on the list being complete to refuse a file shared somewhere unreadable), and that `previous_names` and `is_member` of `conversations.info` are filled as documented.
- That the event of a person's own leaving (`channel_left`, `group_left`) names them as `actor_id`; when it does not, the notice has no person and the project rechecks.
- What `conversations.members` answers to a caller who is not in the conversation, for a Slack Connect (shared) channel, a DM or a group DM, and whether a list can be partial: the documentation (https://api.slack.com/methods/conversations.members) lists the scopes, Tier 4, the pagination (fewer than the limit may come back without being the end) and the errors, and says nothing of those. The kit treats every error and every list that is not whole as "not known" (nobody receives the message), never as "not a member", and a person refused by Slack only hands the question to the next one. Only a real workspace proves the shape for non-members, shared channels, DMs and group DMs.

Socket Mode apps are not allowed in the public Marketplace; use one internal app per workspace (internal apps are also exempt from the reduced `conversations.history` limits of unlisted commercial apps).

## Not in this version

Slash commands, modals and interactivity, `app_mention`, PKCE, Enterprise org installs, a bot user (neither to listen nor to send), following edits and deletions in a backfill, and any call that is not documented.
