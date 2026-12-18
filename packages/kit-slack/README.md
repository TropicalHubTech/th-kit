# @tropicalhub/kit-slack

Slack for server code that listens and answers on behalf of people. Each person connects their own Slack account in one or more workspaces and chooses what is heard. Nothing in this package knows about tickets, customers or AI: it gives a connection, a stream of messages with an audience, reads, writes, a fake Slack and AI tools.

```ts
import {
  createSlack,
  createMemoryConnectionStore,
  createMemoryStateStore,
} from "@tropicalhub/kit-slack";

const slack = createSlack({
  apps: [{ appId: "A0APP1", teamId: "T0TEAM1", clientId, clientSecret, appToken, signingSecret }],
  store: createMemoryConnectionStore(), // implement `ConnectionStore` on your database in production
  states: createMemoryStateStore(),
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
    /* acknowledged, then dropped for a reason that may pass: backfill identity.channelId */
  },
});

// 4. Read and answer as the person.
const session = await slack.session(connection.id, "person-1");
const read = await session.read("G0PROJECT", { marker });
await session.send({ channel: "G0PROJECT", text: mrkdwn`got it, ${hostileText}` });
```

## Who may see a message (privacy)

A person never receives, even indirectly, a DM, group DM or private channel they are not in, even when another person in the same workspace connected an account to the same app.

- Slack sends one event per app, and the `authorizations` of the envelope describe one installation. The kit therefore asks `apps.event.authorizations.list` (app token, `authorizations:read`, the event's `event_context`) for everybody who can see the event, reads it to the last page, and matches each entry to a connection by the exact triple app, workspace and Slack user. Bots never map to a person. The list is never cached between events.
- Anything that leaves the audience in doubt (no `event_context`, a failed or rate-limited page, too many pages, a repeated cursor, a direct-message peer that cannot be read) delivers to nobody and logs a fixed reason, never the text.
- For a private channel, a DM or a group DM the list is not enough: each person it names is also asked, with their own token, whether they are in the conversation (`conversations.info`), and what cannot be confirmed is not delivered. Between the decision and the delivery each connection is read again, so a pause or a new listening choice made meanwhile counts.
- Events about one message are handled in the order they arrived, so a deletion never overtakes its creation.
- A connection hears only what its owner declared (`setListening`): kinds, channels, excluded channels, direct-message peers. The default is nothing. What is outside is dropped before it becomes project data. Paused, revoked or `needs_reauth` connections hear nothing. A kind whose scope the token lacks hears nothing.
- Every read uses the token of the person who asks, never the bot's and never another person's. Reads return `visibleTo: [thatConnection]`. A session is given only to the owner of the connection, and a connection of someone else answers exactly like one that does not exist. The AI tools take the connection from the principal of the call, never from the model's input.
- Every method that takes a connection id also takes the owner (`connections.setListening/pause/resume/checkScopes`, `oauth.disconnect`, `session`), and a connection of somebody else answers `not_found`, like one that does not exist.
- There is no "administrator" read that ignores any of this.
- The same message of a shared channel can arrive through two apps. `identity: { channelId, ts }` is the same on both; deduplicate on it in the project, joining the `visibleTo` lists. `isExternallyShared` tells whether the channel is shared outside the workspace.

The privacy tests (`src/privacy.test.ts`) use two people and two workspaces, and each guard has a test that fails when the guard is removed.

What the guarantee does not cover, on purpose: reads and tools are the person's own access, so `listening` (kinds, channels, excluded channels) and `pause` limit what is heard, not what the person or their assistant asks to read; and a copy the project already stored keeps the `visibleTo` of the moment it arrived (Slack events for somebody leaving a channel are not followed), so remove copies when a person's access ends. A message acknowledged to Slack and then dropped because Slack could not answer who may see it is reported by `onUndelivered` (and a full queue by `onGap`), since Slack does not send it again.

## Connection

OAuth v2 with user scopes, one internal app per workspace, several apps at once. `authorizeUrl` makes a random single-use state (10 minutes, bound to the person). `complete` refuses a state used twice or by someone else, another workspace, an org-wide (Enterprise) install, a mismatch with `auth.test`, and an account already connected by another person. Token rotation is supported: refresh is single-flight and compare-and-swap on a version, and a refresh Slack refuses marks the connection `needs_reauth`. `tokens_revoked` and `app_uninstalled` remove connections and call `onConnectionLost`. `oauth.disconnect` revokes the tokens at Slack and forgets the connection.

`redirectUri` must be HTTPS (a tunnel in development). An app that is not distributed fails in another workspace with `invalid_team_for_non_distributed_app`; the kit answers `not_distributed` with what to do.

New scopes need a new authorization, and scopes are additive. `connections.checkScopes(id, capabilities)` reads the scopes of that connection's token and says in words what is missing.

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

The app-level token needs `connections:write` (Socket Mode) and `authorizations:read`. `createAppManifest(...)` builds the app manifest for a set of capabilities.

## Listening

`slack.listen` opens Socket Mode for each app: the event is acknowledged at once, before the project's handler runs; reconnection uses backoff with jitter and honors Retry-After; a `refresh_requested` or `warning` disconnect opens the new connection before closing the old one; `link_disabled` and a refused app token are fatal (`onFatal`) instead of retried; `stop()` is clean. After a reconnect `onGap` says events may have been missed. Delivery is at least once, with a stable `deliveryId`; edits and deletes are delivered (`change`), and a delete whose audience cannot be known is passed on as an identity only (`audienceKnown: false`) while an edit fails closed.

For HTTP, `verifySlackRequest` checks `v0` signatures (5-minute tolerance, constant-time) and `urlVerificationChallenge` reads the challenge; feed the payload to `slack.listener.receive(appId, payload)`.

## Backfill and context

`session.read(channel, { marker })` reads the conversation from the marker to the end: every page, newest-first pages put back in order, `Retry-After` honored, the replies of the threads it tracks (`trackThread`), including old ones. It says whether it came whole: `complete`, and `cuts` with a reason (`plan_limit` from `is_limited`, `permission`, `rate_limited` with `retryAfterMs`, `unavailable`, `page_cap`, `thread_cap`). The marker moves only over a range that was read whole. Never cut in silence.

Threads are tracked only when the kit saw them or the project seeds them: Slack has no call that lists new replies across a channel, so a thread the kit never saw is not checked.

`session.thread`, `session.around`, `session.conversation` (external or shared, optional guest check that answers `"unknown"` when it cannot know), `session.person`, `session.resolveText` (mentions and links), `session.permalink`, `session.download` (authenticated, redirects followed by hand, token only to the first host, size limit on every path).

## Sending

`send`, `sendDirect`, `edit`, `remove`, `react`, `upload` act as the person (or as the bot with `as: "bot"` when the app has one). Text built with the `mrkdwn` tag is escaped (`&`, `<`, `>`); mention helpers are in `slackText`. A write is repeated only after a 429. A timeout, a network failure, a 5xx or `internal_error` is `unknown_outcome` (Slack documents no idempotency parameter for `chat.postMessage`): read before sending again, with `session.findOwnMessage`, which is a heuristic by exact text after a time. Uploads use `files.getUploadURLExternal`, the bytes, `files.completeUploadExternal`; the last step is a write.

## AI tools

`@tropicalhub/kit-slack/tools` exports `createSlackReadTools(slack)` and `createSlackWriteTools(slack)` in the `@tropicalhub/kit-tools` format, reads apart from writes, always bound to the connection of whoever asks (`context.principal`). Give an assistant the read tools without the write tools when it must not answer in Slack.

## Testing

`createFakeSlack` and `createTestWorld` (from `@tropicalhub/kit-slack/testing`) are an in-memory Slack: several workspaces and people, DMs and private channels, a dropped connection, a lost, repeated or out-of-order event, a 429, a lost answer. `runSlackConformance(name, setup)` is the suite run on the fake and on the client.

## Not confirmed in the documentation

- That several members of one workspace can each authorize an internal app and each get their own token. Slack says tokens are issued "for the user who installed the app and for users who authenticate the app", and that when several users installed the app and can see an event, one event is sent. Confirm on the real workspace before relying on it.
- The pagination fields of `apps.event.authorizations.list` (the kit follows `response_metadata.next_cursor`, with a repeated-cursor and a page cap that fail closed).
- Whether `tokens_revoked` and `app_uninstalled` are subscribed under `bot_events` or `user_events`: the manifest puts them under `bot_events` when there is a bot, otherwise `user_events`.
- The acknowledgement deadline of Socket Mode, redelivery and heartbeat details, and whether Socket Mode delivers user events and serves a distributed app in many workspaces.
- That a message of a channel shared between two workspaces has the same `ts` in both.

Socket Mode apps are not allowed in the public Marketplace; use one internal app per workspace (internal apps are also exempt from the reduced `conversations.history` limits of unlisted commercial apps).

## Not in this version

Slash commands, modals and interactivity, `app_mention`, PKCE, Enterprise org installs, bots as listeners (the bot only sends), an idle watchdog for a silent socket, and any call that is not documented.
