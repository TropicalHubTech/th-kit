# @tropicalhub/kit-slack

Slack for server code that listens and answers on behalf of people. Each person connects their own Slack account in one or more workspaces and chooses what is heard. Nothing here knows about tickets, customers or AI: it gives a connection, a stream of messages with an audience, reads, writes, a fake Slack and AI tools.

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
  states: createMemoryStateStore(), // and `OAuthStateStore`
  journal: createMemoryJournal(), // and `DeliveryJournal`
});

// 1. A person connects (the redirect URI must be HTTPS).
const { url, state } = await slack.oauth.authorizeUrl({
  appId: "A0APP1",
  ownerId: "person-1",
  capabilities: ["public_channels", "private_channels", "direct_messages", "people", "send"],
  redirectUri: "https://example.com/slack/callback",
});
// ...send the person to `url`; on the callback:
const { connection } = await slack.oauth.complete({
  appId: "A0APP1",
  code,
  state,
  ownerId: "person-1",
  redirectUri,
});

// 2. The person chooses what is heard (default: nothing), from what their own token sees.
const session = await slack.session(connection.id, "person-1");
const { items } = await session.conversations(); // id, name, kind, isPrivate, isMember... never a message
await slack.connections.setListening(connection.id, "person-1", {
  kinds: ["private_channel", "im"],
  channels: ["G0PROJECT"],
});

// 3. Listen. Delivery is at least once: deduplicate on `deliveryId`.
await slack.listen({
  onMessage: async (message, { signal, attempt }) => {
    // message.visibleTo: the connections that may see it. message.identity: {channelId, ts}.
    // `signal` is aborted when this attempt ran out of time: stop working.
  },
  onGap: ({ appId, teamId, connections }) => {}, // events may have been missed: backfill
  onUndelivered: ({ identity, connections, change }) => {}, // acknowledged, then not delivered: backfill
  onAccessChanged: (change) => {}, // somebody may no longer see a conversation: ask slack.recheckAudience
});

// 4. Read and answer as the person.
const read = await session.read("G0PROJECT", { marker }); // `marker`: see Backfill
await session.send({ channel: "G0PROJECT", text: mrkdwn`got it, ${hostileText}` });
```

## Who may see a message (privacy)

A person never receives, even indirectly, a DM, group DM or private channel they are not in, even when another person of the same workspace connected an account to the same app. The app acts only as the people who connected: no bot user, no bot token, no read that is not a person's.

- **Public channel.** Slack sends one event per app with a partial `authorizations` field. The kit asks `apps.event.authorizations.list` (app token, `authorizations:read`, the event's `event_context`) for everybody who can see the event, reads it to the last page (`response_metadata.next_cursor` or `cursor_next`) and matches each entry to a connection by the exact triple app, workspace and Slack user. Bots never map to a person. The list is never cached. Private channels and DMs do not use it: Slack's list may be wider than who is in the conversation.
- **Private channel, DM, group DM.** Who is in it is read from Slack when the message is decided and never remembered: `conversations.members` (200 a page, to the last page) with the token of ONE connected person who listens to it, then the other connections if that one is refused or not in the list. Each connection that listens is matched by the exact triple, and a direct chat is heard only when every other member is a person the connection allows. Between the decision and the delivery each connection is read again and the listening judged again (status, kinds, channels, exclusions, scope, direct peers), and a retry reads the members again, so a pause or a leave that comes meanwhile counts. Only a person who excluded channels is asked `conversations.info` (for names), once known to be in it. `directPeers` names Slack user ids only, because a members list carries no workspace.
- **Doubt delivers to nobody** and logs a fixed reason, never the text: no `event_context`, a failed or rate-limited page, too many pages, a repeated or unknown continuation, a person named without a user id, a page of 100 entries or more with no continuation (the page size is not documented), or members that could not be read in full (Slack down, a limit, no `members`, a token that no longer works). The project is then told by connection id, without the conversation, with reason `membership_unverified`. When Slack answers that every person who listens is NOT in the conversation, that is an answer, not a doubt: nothing is delivered, nobody is told and nothing names it.
- **A kind that is missing or contradicts the id is private.** An event with no `channel_type`, or one that says public for an id that does not start with `C`, or direct for one that does not start with `D` (or private for one that starts with `D`), has `kind: null`: who is in it is read, like a private conversation, and a person hears it only if they hear every private kind its id allows (`D`: direct; any other, `G` and `C` included: private channel and group chat). It is delivered with `conversation.kind` null. A public claim that its own id contradicts is never believed.
- **The owner's decision binds every read, not only delivery.** A paused connection reads nothing, and a conversation outside the listening (kind, channels, exclusions, direct peers) is not read: `read`, `thread`, `around`, `conversation`, `members`, `permalink`, `download`, `findOwnMessage`, `latestTs`, channel names in `resolveText` and the AI tools all answer `forbidden`; a paused connection or an excluded conversation is refused before Slack is asked. The connection is judged again before every call to Slack and once more before the result is returned: a pause or a new listening in the middle ends the read with nothing returned. There is no option to read anyway. Sending and reacting are not reads: neither the listening nor a pause limits them. `sendDirect` and `upload` are not limited by the listening either, but a paused connection is refused (`forbidden`), because opening the conversation and reserving the upload address are reads. `session.conversations()` is the one read that ignores the listening, because it is how the listening is chosen; a paused connection still reads nothing there.
- **A file is judged by what Slack says of it.** `session.download(fileId)` asks `files.info` with the person's own token and downloads only when a conversation Slack lists the file in is readable by this connection. A channel, URL or host named by the caller is never believed: the address comes from Slack's answer, must be a Slack file host on the default https port with no login, and the owner's decision is judged again after the bytes arrive.
- **Losing access is told for every connection of the person, whatever its status**, and only to its owner: `onAccessChanged` carries `affected: [{ connectionId, ownerId }]` (null when the event names no person: call `recheckAudience`). A person is named by workspace and user together: an event whose person belongs to another workspace (its `team`), or that names no workspace, is not taken for the connection with the same user id (with no workspace it names nobody: recheck), and a `tokens_revoked` or `app_uninstalled` that names no workspace is not acted on. Every read of the connection store (an event, `recheckAudience`, `onGap`) keeps only connections of that app and workspace whose id is `appId:teamId:slackUserId` and that have an owner, whatever the store returns. An event that names no person and is not about a public channel (`group_*`, `channel_id_changed`) is told only when a connection that listens to private channels is confirmed in the conversation; otherwise it is not told and nothing names it, and when Slack cannot say who is in it the event is not acknowledged, so Slack sends it again. A `channel_id_changed` is told to the project only when somebody who listens is confirmed in the conversation; a person who only named the old id in `channels` or `excludeChannels` is not read with their token, so a paused or disconnected connection keeps the old id and must set `listening` again after it resumes. A private channel that was deleted or archived answers nothing to `conversations.members`, so when the event names nobody the kit cannot prove who was in it and says nothing: reconcile with `session.conversations()`; this is a decision for the client. A paused connection is told too, because that is how the project withdraws a copy it holds. Events: `member_left_channel`, `channel_left`, `group_left`, archives, deletions; `channel_id_changed` makes the kit follow the new id in `listening.channels` and `excludeChannels`. **A public channel that becomes private** is told through `onAccessChanged` (`reason: "converted_to_private"`, `userId` and `affected` null: recheck) and names the channel, because it WAS public and its id is no secret; nothing else is named. Slack's own event `channel_converted_to_private` is not subscribed: its manifest validator refuses it as a user event, so an app of person tokens never receives it. The documentation lists `channel_convert_to_private` as a message subtype but does not say which `message.*` events carry it or to whom: the kit tells the project when such a message arrives, and, whatever arrives, at the NEXT message of that channel that comes as a private channel when the kit had seen it as public (`message.channels` said so; in memory, so a restart forgets it). Not covered: a conversion that nobody connected hears about and that no message follows, or one that follows a restart. `recheckAudience` always judges by what Slack says now, so after a conversion those who are not in the channel are `cannotSee`; but nothing calls it for you. `slack.recheckAudience({ appId, channelId })` asks every connection of the app, with its own token and its listening judged first, who can still see it (`canSee`, `cannotSee`, `unknown`).
- **A private conversation nobody confirmed is not named to the project.** The journal (your storage, the same trust boundary as your connection store, never shown to a person) must hold the channel and the `ts` of an acknowledged event, the event id and `event_ts`, and the connections whose cheap rules say they listen to it, never the text, BEFORE anybody is confirmed: a crash then has to be recoverable. The entry is deleted as soon as the project was told the outcome (delivered, dropped, or `onUndelivered`), or stays while the project cannot take the notice. The dedupe store and the log never get it: until somebody who listens is confirmed in the conversation the dedupe store sees the event id alone, and the key that carries the channel and the `ts` is claimed only after. `onUndelivered` carries the identity of a private conversation only when somebody who still listens (not paused, not excluded) is confirmed in it with their own token; otherwise `identity` is `null` and `connections` says what to backfill, or nothing is said. One exception by design: a deletion in a PUBLIC channel whose audience cannot be known reaches `onDeletionWithoutAudience({ appId, teamId, identity })` and never `onMessage`: use it to remove a copy you hold. A deletion in a private conversation whose members cannot be read is asked again (with a growing wait, `deliveryAttempts` times) and, if it stays unreadable, is never named: whoever listens and could not be asked gets `onUndelivered` with `identity` null (a deletion nobody is confirmed in is not a deletion the project may learn the conversation from). It is at least once: a callback that fails leaves the journal entry and every upkeep calls it again until it is taken, so removing the same copy twice must be harmless.
- **A new id goes only to who is in the conversation.** When the id of a private conversation changes, the id a person named in `channels` or `excludeChannels` follows to the new one only if they are confirmed to be in it, and the project is told only when somebody who listens is. Naming an id is no way to learn the id of a conversation one is not in.
- **Excluded by id, id changed without an event.** The kit also records the names of an excluded channel, so a conversation with such a name stays excluded whatever its id. If the names could not be read then, or the connection was paused (a paused connection reads nothing), the exclusion is by id only until `setListening` is called again: prefer a `channels` allow-list when that matters.
- **Cost.** A message in a private conversation costs one read of its members (one more page per 200) and no read of the conversation itself. See Performance.
- `identity: { channelId, ts }` names a message inside one workspace; do not merge copies across workspaces on it. Events about one message are handled in arrival order, and a creation or edit after the deletion, or an edit older than the one delivered, is dropped (in memory, bounded, not across a restart); `eventTs` and `message.editedTs` let you order what you store.
- Ids are validated before they are sent (one id, never `"U1,U2"`: `session.person`, `send`, `sendDirect`...), `chat.update` sends `parse: none`, an empty client secret, app token, client id or signing secret fails at `createSlack`, and an empty or blank owner names no person (it answers like a connection that does not exist).
- Two changes to one connection never undo each other: the store writes only from the version it holds, a removed connection never comes back and its versions are never reused. Run the conformance suites on your stores.

Not covered, on purpose: a copy the project already stored keeps the `visibleTo` of the moment it arrived, so when `onAccessChanged` fires, recheck and remove or restrict copies.

## Connection

OAuth v2 with user scopes, one internal app per workspace, several apps at once. `authorizeUrl` makes a random single-use state (10 minutes, bound to the person). `complete` refuses a state used twice or by someone else, another workspace, an org-wide (Enterprise) install, a mismatch with `auth.test`, and an account already connected by another person. Token rotation is supported (tokens Slack rotated that the store does not take are kept in memory, used meanwhile and saved again with growing waits until the store answers; only a process that dies before that loses them, and the person connects again): refresh is single-flight in a process and a compare-and-swap across processes, the loser waits (`refreshWaitMs`, 5 s) for the winner's tokens, and only a refresh Slack refuses with nothing newer stored marks the connection `needs_reauth`. A token that is invalid or revoked (`invalid_auth`, `token_revoked`, `account_inactive`) marks it too, but an expired one is refreshed first (also when a revocation event arrives). A connection becomes `needs_reauth` once, only from `active`: a paused connection stays paused and a revoked one stays revoked. Tokens that were rotated and stored afterwards (a winner whose write came late, even past the deadline) lift a `needs_reauth` a loser marked meanwhile, because they are valid; they never lift a pause, a revocation or a removed connection. `onConnectionLost(connection, "needs_reauth")` is told at least once: when it happens and again at every upkeep (also after a restart) until the project takes it, not again once taken, and again when it stops working again after a lift. Nothing tells the project that a late refresh lifted it: read the connection's `status`, or take a later delivery as proof that it works. Nothing is forgotten: the person connects again and the same connection is updated. A connection that needs the person hears nothing new until then. A message that was being decided when its token died is not left out in silence: whoever was listening gets `onUndelivered` (reason `membership_unverified`, `identity` null: never the conversation) to backfill after connecting again, unless another listening person's token could read who is in the conversation and delivered it to the rest. A paused or removed connection is told nothing. `oauth.disconnect` revokes the tokens and forgets the connection. `redirectUri` must be HTTPS. An app that is not distributed fails elsewhere with `invalid_team_for_non_distributed_app`; the kit answers `not_distributed`.

New scopes need a new authorization, and scopes are additive. `connections.checkScopes(id, ownerId, capabilities)` says in words what the token lacks.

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

The app-level token needs `connections:write` (Socket Mode) and, to hear public channels, `authorizations:read`. `createAppManifest(...)` builds the manifest: the scopes and events of the capabilities, the access-change events (`channel_converted_to_private` is never emitted: see "A public channel that becomes private") and the lifecycle events `tokens_revoked` and `app_uninstalled`.

## Choosing what to listen to

`session.conversations({ types?, cursor?, pageSize?, maxPages? })` lists what the person's own token sees, by `conversations.list` ([docs](https://api.slack.com/methods/conversations.list); Tier 2, so 20 or more calls a minute; `channels:read`, `groups:read`, `im:read`, `mpim:read`, all in the table above). It is used rather than `users.conversations` because that one lists only conversations the person belongs to, and choosing needs the public channels they have not joined. Each item is `{ id, name, kind, isPrivate, isExternallyShared, isMember, peerId }`: `name` is `null` and `peerId` is the other person for a DM; never a message. Archived ones are left out. A private channel, DM or group DM the person is not in is never listed: Slack lists only what the token sees. `types` takes `public_channel`, `private_channel`, `im`, `mpim` and defaults to the kinds whose `:read` scope the token holds. It works before any listening exists and ignores the listening.

One call reads up to `maxPages` pages (default 5) of `pageSize` (1 to 999, since Slack wants a limit under 1000; default 200, the size it recommends) and returns `nextCursor` (`null` at the end). Slack drops archived channels after cutting a page, so an empty page with a cursor is not the end; only an empty cursor is. A page that fails ends the call with what was read, `complete: false`, a `cuts` entry (`rate_limited`, `permission`, `unavailable`, or `page_cap` when the ceiling was reached) and the cursor to resume from.

## Listening

`slack.listen` opens Socket Mode for each app. An envelope is acknowledged **after** the journal holds its identity (app, workspace, channel, `ts`, event id, message, edit or deletion, the connections that listen, the process and its lease: never the text), so what is not accepted comes again from Slack. Everything the project provides answers within one deadline (`projectTimeoutMs` of `createSlack`, 5 s, real time): the connection store, the journal, the OAuth state store, the dedupe store, a secret given as a function (`clientSecret`, `appToken`, `signingSecret`) and a custom `fetch` (cut at `timeoutMs`; a file download has its own, 60 s for the headers and the body together, and an upload 120 s). It is applied once, where the kit receives them, so no call site can forget it, and a call that throws at once is a failure too. A read that is late is `unavailable`; a write that is late is `unknown_outcome` (it may have happened) and is never repeated blindly; what answers after the deadline is ignored. A `record` that fails leaves the envelope unacknowledged (and a record that lands late is taken off the journal), a message whose connection store or secret did not answer is told through `onUndelivered` (or left unacknowledged when it could not be taken), and the kit works again as soon as the project does. A `settle` that fails is retried at the next upkeep and never holds a slot. Delivery uses a bounded `concurrency` (16) and queue (`queueMax`, 1000): beyond it envelopes are not acknowledged, Slack sends them again, and the overload is one `onGap`.

**Two processes on one journal is a normal case** (a deploy overlaps the old and the new). An entry belongs to one process while its lease (`journalLeaseMs`, 30 s, renewed on its own timer) holds. Any live process takes over expired entries every `maintainEveryMs` (a third of the lease) and at start, reports them through `onUndelivered` (`recovered`) and settles them; a clean `stop` gives back what it did not finish. The lease is kept by the journal's own clock, so processes whose clocks differ never take over what is alive. Recording an id again while its lease holds changes nothing. Run `runDeliveryJournalConformance` on a journal on a database: it must hand an expired entry to exactly one process.

An `onMessage` handler gets an `AbortSignal` and the attempt number. One that takes longer than `handlerTimeoutMs` (30 s) fails its attempt and its signal is aborted; the next attempt (same `deliveryId`, up to `deliveryAttempts`, 3) starts only after the first ended and the audience was judged again. A handler that ignores the signal for `handlerAbortGraceMs` (5 s) is given up (`onDeliveryFailed`, `onUndelivered`) and keeps its place against `concurrency`: honour the signal, the kit cannot stop code that does not stop. What waits behind stuck handlers for `handlerTimeoutMs` goes to `onUndelivered` with reason `handlers_stuck`. Every callback may return a promise, awaited with `callbackTimeoutMs` (10 s); a rejection or silence is logged, never a crash. A failed `onUndelivered` leaves the journal entry for the next upkeep; a failed `onConnectionLost` or `onAccessChanged` keeps the connection and Slack sends the event again (`onConnectionLost` with reason `needs_reauth` forgets nothing and is told at least once, see Connection).

`onUndelivered` carries `appId`, `teamId`, `change` (new message, edit or deletion: an edit or deletion is not found by reading again), `identity` (null when no listener was confirmed in a private conversation), `connections: [{ connectionId, ownerId }]` (each with its owner; `ownerId` is `null` only for a connection the store could not be read for at that moment) and a reason (`error`, `recovered`, `handlers_stuck`, `visibility_unknown`, `membership_unverified`, `no_authorization_matches`). `messageTs` (the `ts` of the message), `eventTs` (Slack's clock for the event) and `eventId` are said only with `identity` or for a public channel, and are `null` for somebody who may not be in a private conversation (`membership_unverified`): they are data of it. Where said, a creation notice and a deletion notice of one message share `messageTs` and `eventTs` orders them (a recovered creation must not be shown after its deletion). A conversation nobody listens to is not journaled. The default journal lives in memory and survives nothing: in production give one on your database.

`listen` returns after the first attempt to connect (a network that is down at boot is retried, see `status()`); recovery of a dead process's entries runs in the background. `stop({ timeoutMs })` stops the sockets, waits for the work in hand, gives the journal back what it did not finish and returns `{ unfinished }`. At that point every call the listening run still waits on (the project's stores and callbacks, Slack, retries and their waits included) is abandoned and its timer cleared, no callback is started and nothing more is written to the journal, so the process can exit. There are three exceptions: a token refresh that was already running is finished (it holds a timer for up to `refreshWaitMs` and writes the rotated tokens to the store, because Slack has already rotated them). A `journal.record` whose answer came after its deadline is settled when it lands, even after a stop (the one journal write after a stop), so nobody takes over an event Slack sends again. The third is the retry that saves rotated tokens the store did not take (OAuth section): it is unref'd, so it never keeps the process alive, and a process that exits first loses those tokens. What your code calls through the public API (`session`, `connections`, `oauth`, tools) carries no such end and works the same before, during and after a stop; `listen` starts a new run. After a start the first connection reports a gap since the last frame of the previous run (`from: null` when that record cannot be read). Reopening a socket waits longer each time (jitter, ceiling, `Retry-After`) until a connection stayed up `stableAfterMs` (10 s). **One `onGap` covers a whole episode**, called once the connection is stable, with `appId`, `teamId`, `from`, `to` and `connections: [{ connectionId, ownerId }]`: the connections of that app and workspace that are active and listen to something at that moment (`null` when the store could not be read: backfill every connection of the app). `onGap` is delivered **at least once**: a callback that rejects or is late is called again with a growing wait until it is taken, and the last frame time is not written past the hole until then, so a process that dies meanwhile reports the gap again at the next start. An app token function that fails or does not answer in time is the reason `app_token_unavailable` (`status().lastProblem`, the `socket_problem` log) and is asked again with the same growing wait; `stop` ends the waiting. A silent socket is replaced after `silenceTimeoutMs` (30 s); `link_disabled` and refusals that cannot change (`invalid_auth`, `token_revoked`...) are fatal (`onFatal`).

For HTTP, `slack.listen({ socket: false, onMessage, ... })` configures the same listener without Socket Mode. Check each request with `await slack.verifyRequest(appId, { body, signature, timestamp })` (`v0` signature, 5-minute tolerance, constant time, the secret of that app, `wrong_app` for another app's payload) and answer 200 only when `await slack.listener.accept(appId, payload)` is true; false (journal failed, full queue, nothing listening yet) means answer 5xx so Slack sends it again. Slack's retries are limited: size `queueMax` and `concurrency` to your traffic.

## Backfill and context

`session.read(channel, { marker })` reads from the marker to the end: every page, newest-first pages put back in order, `Retry-After` honored. `complete` and `cuts` say whether it came whole (`plan_limit`, `permission`, `rate_limited`, `unavailable`, `page_cap`, `thread_cap`, `call_cap`); the marker moves only over a range read whole; nothing is cut in silence. A read makes at most `maxCalls` calls (150, history and threads together). **The `marker` is yours to keep:** store the `marker` that `session.read` returns (it is JSON) per connection and conversation, and pass it back next time; with none, start from `emptyMarker()`, optionally with `since`.

Replies: every top-level message read is tracked and checked on the next reads in turn, while its last activity is within `threadWindowMs` (14 days) of the newest message read (Slack's timestamps, never the local clock). A reply to an older message is not found by a read; `trackThread` adds a parent the kit has not read. **Edits and deletions of messages already read are not covered** (`editsAndDeletions: "not_covered"`): keep listening to events for those.

**After an outage** (`onGap`, `onUndelivered`) a conversation that had no marker yet is covered by listing what the person sees, keeping what the connection listens to, and reading each from an empty marker (or the window you choose). **Resuming a paused connection does not fetch the period it was paused**: the project must read it.

```ts
onGap: async ({ connections }) => {
  for (const { connectionId, ownerId } of connections ?? []) {
    const session = await slack.session(connectionId, ownerId); // follow nextCursor when it is not null
    for (const c of (await session.conversations()).items)
      if (listenRefusal(session.connection, { id: c.id, kind: c.kind }) === null)
        await save(c.id, await session.read(c.id, { marker: markerOf(c.id) ?? emptyMarker(), since }));
  }
},
```

`session.thread`, `around`, `conversation` (external or shared; optional guest check that answers `"unknown"` when it cannot know), `resolveText` (mentions and links), `permalink` and `download` (authenticated, redirects followed by hand to a Slack host on the default https port, token only to the first host, size limit on every path) all obey the listening; `person` and the file lookup that `download` starts with ask Slack before the conversation is known, so they are not bound by it.

## Sending

`send`, `sendDirect`, `edit`, `remove`, `react`, `upload` act as the person. Text built with `mrkdwn` is escaped; mention helpers are in `slackText`. Text over 4,000 characters is refused before Slack is called (Slack would split a longer post and refuse a longer update); `splitText(text, { max })` divides at a paragraph, line or space, never inside a `<...>` token, and sending the pieces is your choice. A write is repeated only after a 429. A timeout, network failure, 5xx, `internal_error` or a 200 that is not Slack's answer is `unknown_outcome` (Slack documents no idempotency for `chat.postMessage`): read `session.latestTs({ channel, threadTs? })` **before** sending, and when the outcome is unknown `session.findOwnMessage({ channel, text, afterTs })` looks for the same text from this person after that ts. It answers `{ status: "found", messages }` or `{ status: "unknown", reason }`, never "not sent": sending again is the person's decision. Both are reads, so the listening binds them (outside it they answer `forbidden`, and the kit cannot settle that send: ask the person). Uploads use `files.getUploadURLExternal`, the bytes and `files.completeUploadExternal`; the last step's `unknown_outcome` carries `fileId`.

## AI tools

`@tropicalhub/kit-slack/tools` exports `createSlackReadTools(slack)` and `createSlackWriteTools(slack)` in the `@tropicalhub/kit-tools` format, reads apart from writes, always bound to the connection of whoever asks (`context.principal`); an optional `workspace` (`T...`) is needed only when the person has several. Give an assistant the read tools without the write tools when it must not answer in Slack. Listing conversations is not a tool: choosing what is heard is the person's.

| Tool                     | Input (besides `workspace`)                  | Output                                                          |
| ------------------------ | -------------------------------------------- | --------------------------------------------------------------- |
| `slack_list_workspaces`  | none                                         | `workspaces: [{ workspace, status, hears }]`                    |
| `slack_get_conversation` | `channel`                                    | `id, kind, name, isExternal, isShared, hasGuests, isArchived`   |
| `slack_read_recent`      | `channel`, `limit` (1 to 100, default 20)    | `messages, complete, cuts, threadsRead`                         |
| `slack_read_thread`      | `channel`, `threadTs`                        | `messages, complete, cuts`                                      |
| `slack_read_around`      | `channel`, `ts`, `before`, `after` (0 to 50) | `messages, complete, cuts`                                      |
| `slack_get_person`       | `userId`                                     | `id, name, isBot, isGuest`                                      |
| `slack_get_permalink`    | `channel`, `ts`                              | `permalink`                                                     |
| `slack_send_message`     | `channel`, `text`, `threadTs`                | `status` (`done`, `unknown_outcome`, `failed`), `channel`, `ts` |
| `slack_edit_message`     | `channel`, `ts`, `text`                      | same                                                            |
| `slack_delete_message`   | `channel`, `ts`                              | same                                                            |
| `slack_add_reaction`     | `channel`, `ts`, `name`                      | same                                                            |

`slack_read_recent` is a window, not the history: `complete` says whether it reached the start, and `threadsRead: false` says apart that thread replies were not read (it is no reason to call the window incomplete). A failed call answers `error: { reason, message, retryAfterMs? }` in place of the fields above, with `reason` one of `not_readable`, `not_connected`, `reconnect`, `rate_limited`, `invalid_input`, `unavailable`. `not_readable` has one text for a conversation that does not exist, one the person is not in, a paused connection, one outside what they hear and a missing scope for its kind, so a model learns nothing about somebody else's conversation. Messages come from the kit, never from Slack.

## Testing

`createFakeSlack` and `createTestWorld` (from `@tropicalhub/kit-slack/testing`, Bun and Node) are an in-memory Slack: several workspaces and people, DMs as Slack words them (`user` names the other person) and private channels, a dropped, muted or redelivered connection, a lost, repeated or out-of-order event, someone leaving, a channel changing id, a 429 with and without Retry-After, a lost answer, a clock that disagrees with Slack's. `@tropicalhub/kit-slack/conformance` (Bun's test runner) has `runSlackConformance(name, setup)` for the session, and one suite for each store you implement: `runConnectionStoreConformance`, `runDeliveryJournalConformance`, `runDedupeStoreConformance` (a key is claimed by exactly one caller) and `runOAuthStateStoreConformance` (a state is taken once, atomically, and comes back unchanged; expiry and owner are judged by `oauth.complete`). Each takes a factory that must return an EMPTY store on every call; their doc comments say what else they need (none needs a clock).

## Performance

Measured on the in-memory fake, so these are the kit's own cost, not Slack's latency (`bun run bench:slack`). With <!-- bench:slack.people -->31 connected people who all listen and 2 active private channels, a message costs <!-- bench:slack.callsPerPrivateMessage.conversationsMembers -->1 `conversations.members` call, <!-- bench:slack.callsPerPrivateMessage.authorizationsList -->0 authorization calls and <!-- bench:slack.callsPerPrivateMessage.conversationsInfo -->0 `conversations.info`. Nothing is kept between messages, so there is no time to configure. `conversations.members` is Tier 4 (100 or more a minute for each method, workspace and app): a channel of thousands of members costs a page per 200 on every message.

| What                                                                                | Measured                                                                                                                       |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Messages decided and delivered to 31 people, one process                            | <!-- bench:slack.messagesPerSecond -->981 messages per second                                                                  |
| Listing <!-- bench:slack.listing.conversations -->1,000 conversations at 200 a page | <!-- bench:slack.listing.slackCalls -->5 `conversations.list` calls                                                            |
| Size (gzip), `.` and `./tools`                                                      | <!-- bench:size.sizes.kit-slack.gzipBytes /1000 -->30.2 KB and <!-- bench:size.sizes.kit-slack/tools.gzipBytes /1000 -->3.5 KB |

## Not confirmed in the documentation

What only a real workspace proves; the kit assumes the safe side and none of it is tested against Slack:

- Whether a message with subtype `channel_convert_to_private` reaches a person's token, in which `message.*` event and to whom (the documentation lists the subtype and is silent on delivery).
- That user events (`message.channels`, `.groups`, `.im`, `.mpim`) arrive over Socket Mode for the people who authorized the app, and that Socket Mode serves a distributed app in many workspaces.
- Whether `tokens_revoked` and `app_uninstalled` are subscribed under `bot_events` or `user_events` (the manifest uses `user_events`, since the app has no bot), the exact names and payloads of the access-loss events, and that `channel_left` and `group_left` name the person as `actor_id` (when not, the notice has no person and the project rechecks).
- The continuation field of `apps.event.authorizations.list` (the kit reads `next_cursor` and `cursor_next`, and treats any other, or a full page with none, as incomplete), and that the list names each person when several listen to one public channel.
- The acknowledgement deadline of Socket Mode, the details of redelivery, and how often Slack pings a socket (the watchdog assumes the official SDK's 30 s: change `silenceTimeoutMs` if a real workspace shows otherwise).
- That a message of a channel shared between two workspaces has the same `ts` in both.
- That `files.info` lists, for the asking token, only the conversations that person can see; that `previous_names` and `is_member` of `conversations.info` are filled as documented; and that `conversations.list` omits `is_member` for a DM (the kit then takes the person to be in it) and lists a private channel only to its members.
- What `conversations.members` answers to a non-member, for a Slack Connect channel, a DM or a group DM, and whether a list can be partial ([documentation](https://api.slack.com/methods/conversations.members): scopes, Tier 4, pagination where fewer than the limit may come back without being the end, errors; silent on those). Every error and every list that is not whole is "not known" (nobody receives the message), never "not a member".

Socket Mode apps are not allowed in the public Marketplace; use one internal app per workspace (internal apps are also exempt from the reduced `conversations.history` limits of unlisted commercial apps).

## Not in this version

Slash commands, modals and interactivity, `app_mention`, PKCE, Enterprise org installs, a bot user (neither to listen nor to send), following edits and deletions in a backfill, and any call that is not documented.
