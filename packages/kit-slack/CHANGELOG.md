# @tropicalhub/kit-slack

## 0.1.4

### Patch Changes

- Updated dependencies [f0b90a4]
  - @tropicalhub/kit-tools@0.6.0

## 0.1.3

### Patch Changes

- Updated dependencies [25b81b4]
  - @tropicalhub/kit-tools@0.5.0

## 0.1.2

### Patch Changes

- Updated dependencies [4c3de2e]
  - @tropicalhub/kit-tools@0.4.0

## 0.1.1

### Patch Changes

- 9d6b95a: The write tools tell the model the real limit of a message (4,000 characters, it said 39,000), so a longer text is refused as too long instead of with a message about an invalid id.
- Updated dependencies [9d6b95a]
  - @tropicalhub/kit-tools@0.3.1

## 0.1.0

### Minor Changes

- fe4968a: New package: Slack for server code that listens and answers for people. One connection per person and workspace (OAuth v2 with user scopes, token rotation), declared listening over Socket Mode with an audience on every message (nobody known to be allowed to see a message receives nothing), `session.conversations()` to choose what to hear, backfill that says when it was cut, context reads, sends that never repeat an unconfirmed write, a delivery journal with leases so nothing acknowledged is lost in silence (`onUndelivered` and `onGap` name the connections and their owners), files judged by what Slack says of them, AI tools (`./tools`) whose failures say why without revealing another person's conversation, an in-memory fake Slack (`./testing`) and conformance suites for every store you implement (`./conformance`).

  Every read, a file download included, survives a short network failure inside its deadline, and `SlackError.failure` says what got in the way (`dns`, `timeout`, `refused`, `disconnected`, `tls`, `network`, `bad_answer`).

  Found in a real workspace: two edits of one second are both delivered (Slack gives `edited.ts` in whole seconds), and `oauth.disconnect` revokes the refresh token too.
