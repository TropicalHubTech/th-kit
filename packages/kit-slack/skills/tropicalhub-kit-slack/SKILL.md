---
name: tropicalhub-kit-slack
description: Guides correct use of @tropicalhub/kit-slack, the server-side Slack kit that listens and answers on behalf of people (createSlack, oauth.authorizeUrl and complete, connections.setListening, listen, session.conversations, session.read, send, createSlackReadTools, createSlackWriteTools, createTestWorld, runSlackConformance, verifyRequest, createAppManifest). Use when code connects a person's Slack account, listens to channels, DMs or private channels over Socket Mode, backfills or reads Slack history and threads, sends or edits messages, handles rate limits, scopes or privacy of who may see a message, tests Slack code without a workspace, or imports @tropicalhub/kit-slack.
---

# @tropicalhub/kit-slack

Use this skill whenever server code talks to Slack for people through `@tropicalhub/kit-slack`.

## Mental model

- One connection per person, workspace and app (`appId:teamId:slackUserId`), made by OAuth v2 with user scopes.
- Listening is declared per connection (`setListening`); the default hears nothing. The person chooses from `session.conversations()`: channel data of what their own token sees, never a message, not limited by the listening.
- Every delivered message carries `visibleTo` (connection ids) and `identity {channelId, ts}`. No known audience means no delivery. Never widen it or read with another person's token. Delivery is at least once: deduplicate on `deliveryId`.
- The owner's pause and listening bind every read (`read`, `thread`, `around`, `download`, tools): a refused read is `forbidden`.
- An envelope is acknowledged only after the `journal` holds its identity (never the text). What fails after that reaches `onUndelivered` (`identity` null when no listener is confirmed in a private conversation; `connections: [{ connectionId, ownerId }]` to backfill). `onGap` carries `teamId` and the same pairs for the active, listening connections (`null`: backfill all). In production give stores that pass the `run...Conformance` suites.
- A deletion with no known audience goes to `onDeletionWithoutAudience` (remove a copy you hold), never to `onMessage`. After `onAccessChanged` ask `slack.recheckAudience`.
- A read says if it was cut; edits and deletions are not covered. Keep the `marker` it returns and pass it back. Resuming a pause does not read the paused period: the project must.
- `unknown_outcome` on a write means read before repeating (`latestTs` before sending, then `findOwnMessage`: found or unknown, never "not sent"). Text is limited to 4000 characters (`splitText`).
- AI tools (`./tools`) answer a failure as `error: { reason, message }`; `slack_read_recent` says `threadsRead: false` apart from `complete`.

## Patterns

```ts
const session = await slack.session(connectionId, ownerId); // owner checked
const { items, nextCursor } = await session.conversations({ types: ["private_channel"] }); // to choose what to hear
const read = await session.read(channel, { marker });
save(read.marker); // moves only over what came whole
if (!read.complete) report(read.cuts);

const afterTs = await session.latestTs({ channel }); // before sending
try {
  await session.send({ channel, text: mrkdwn`status: ${untrusted}` });
} catch (error) {
  if (!isSlackError(error, "unknown_outcome")) throw error;
  const found = await session.findOwnMessage({ channel, text, afterTs }); // found | unknown
}
```

## Test

Use `createTestWorld()` from `@tropicalhub/kit-slack/testing` (Bun and Node): two workspaces, people, DMs, `fake.dropNextEvent()`, `fake.failNext({ method, status: 429 })`, `fake.leaveWithEvent()`. `@tropicalhub/kit-slack/conformance` (Bun) has `runSlackConformance` and one suite per store (`runConnectionStoreConformance`, `runDeliveryJournalConformance`, `runDedupeStoreConformance`, `runOAuthStateStoreConformance`; each factory returns an empty store).

## What is not confirmed

Read the "Not confirmed in the documentation" section of the README before relying on user events over Socket Mode, the lifecycle events, or the names of the access-loss events. There is no bot in this version.
