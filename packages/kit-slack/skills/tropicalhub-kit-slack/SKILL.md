---
name: tropicalhub-kit-slack
description: Guides correct use of @tropicalhub/kit-slack, the server-side Slack kit that listens and answers on behalf of people (createSlack, oauth.authorizeUrl and complete, connections.setListening, listen, session.read, send, createSlackReadTools, createSlackWriteTools, createFakeSlack, createTestWorld, runSlackConformance, verifySlackRequest, createAppManifest). Use when code connects a person's Slack account, listens to channels, DMs or private channels over Socket Mode, backfills or reads Slack history and threads, sends or edits messages, handles Slack rate limits, scopes or privacy of who may see a message, tests Slack code without a workspace, or imports @tropicalhub/kit-slack.
---

# @tropicalhub/kit-slack

Use this skill whenever server code talks to Slack for people through `@tropicalhub/kit-slack`.

## Mental model

- One connection per person, workspace and app (`appId:teamId:slackUserId`), made by OAuth v2 with user scopes. One internal app per workspace.
- Listening is declared per connection (`setListening`); the default hears nothing.
- Every delivered message carries `visibleTo` (connection ids) and `identity {channelId, ts}`. No known audience means no delivery. Never widen it, never read with another person's token.
- Delivery is at least once: deduplicate on `deliveryId`; `identity` names a message inside one workspace only.
- The owner's pause and listening bind every read (`session.read`, `thread`, `around`, `download({ channel })`, tools): a refused read is `forbidden`.
- An envelope is acknowledged only after the `journal` holds its identity (never the text). Everything that fails after that reaches `onUndelivered`: backfill that conversation. Give a real `journal`, and a `ConnectionStore` that passes `runConnectionStoreConformance`, in production.
- `onAccessChanged` says somebody may have lost a conversation: ask `slack.recheckAudience`.
- A read says if it was cut, and that edits and deletions are not covered. `unknown_outcome` on a write means read before repeating; `findOwnMessage` answers found or unknown, never "not sent".

## Patterns

```ts
const session = await slack.session(connectionId, ownerId); // owner checked
const read = await session.read(channel, { marker });
save(read.marker); // moves only over what came whole
if (!read.complete) report(read.cuts);

try {
  await session.send({ channel, text: mrkdwn`status: ${untrusted}` });
} catch (error) {
  if (!isSlackError(error, "unknown_outcome")) throw error;
  const found = await session.findOwnMessage({ channel, text, since }); // found | unknown
}
```

## Test

Use `createTestWorld()` from `@tropicalhub/kit-slack/testing` (Bun and Node): two workspaces, people, DMs, `fake.dropNextEvent()`, `fake.duplicateNextEvent()`, `fake.failNext({ method, status: 429 })`, `fake.muteSockets()`, `fake.leaveWithEvent()`. `@tropicalhub/kit-slack/conformance` (Bun's test runner) has `runSlackConformance` and `runConnectionStoreConformance`.

## What is not confirmed

Read the "Not confirmed in the documentation" section of the README before relying on user events over Socket Mode, the lifecycle events, or the names of the access-loss events. There is no bot in this version.
