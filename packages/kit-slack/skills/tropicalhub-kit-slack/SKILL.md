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
- Delivery is at least once: deduplicate on `deliveryId`, and across apps on `identity`.
- A read says if it was cut. `unknown_outcome` on a write means read before repeating.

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
  const found = await session.findOwnMessage({ channel, text, since });
}
```

## Test

Use `createTestWorld()` from `@tropicalhub/kit-slack/testing`: two workspaces, people, DMs, `fake.dropNextEvent()`, `fake.duplicateNextEvent()`, `fake.failNext({ method, status: 429 })`. Run `runSlackConformance` over your own transport.

## What is not confirmed

Read the "Not confirmed in the documentation" section of the README before relying on several members of one workspace each authorizing an internal app, or on Socket Mode details.
