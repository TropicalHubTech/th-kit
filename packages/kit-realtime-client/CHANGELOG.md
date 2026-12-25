# @tropicalhub/kit-realtime-client

## 0.2.1

### Patch Changes

- Published from GitHub Actions with npm provenance, so the origin of the package can be verified. No change in behaviour.
- Updated dependencies
  - @tropicalhub/kit-realtime@0.3.2

## 0.2.0

### Minor Changes

- 90838df: Fixed: a channel the server could not open at that moment (`unavailable`, `too_many_subscriptions`) stayed silent until the next reconnect, and is now asked for again with backoff; leaving a screen before the server answered left the subscription open there, holding one of its places. When access changes (4403) the client comes back at once and asks again for what had been refused, so `onForbidden` may run again on a channel that is still refused.

### Patch Changes

- 9680b2d: Fixed: the reconnect wait started over on every `hello`, so a server that accepts the connection and drops it right away (rate limit, a crash after the handshake) was asked again about twice per second by every client, and `poll` never ran. Connections that die before a heartbeat now count as failed attempts from the second one in a row: the wait grows and polling starts.
- bf16a36: Fixed: the client remembered the last 128 event ids of a channel, while the hub may send up to 200 late rows again on every resume. Past 128, every repeated event reached `onEvent` a second time, after newer ones. It now remembers 1,024.
- 464846a: Fixed: an exception in one screen's `onEvent`, `onResync` or `onForbidden` kept the event from the other subscribers of the channel (it was already marked as seen, so it was lost for them), and one in an `onStatus` listener could stop the client from ever reconnecting. Each handler now runs on its own; what it throws still surfaces as an uncaught error.
- 8624dd8: Fixed: a subscriber added to a channel while the socket was down never got `onResync` when the channel resumed without a gap, so that screen stayed without its first state. It is now called once for whoever joined meanwhile; the subscribers that were already there are not asked to read again.
- c31ce19: Fixed: when a `poll` was still in flight while the socket came back and dropped again, two polling loops ran for the same subscriber, doubling the requests, and one of them could not be cancelled. Each subscriber now has at most one.
- Updated dependencies [a9547cf]
- Updated dependencies [fa4d7a8]
- Updated dependencies [d68d86d]
- Updated dependencies [d539437]
- Updated dependencies [89561de]
  - @tropicalhub/kit-realtime@0.3.1

## 0.1.4

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- Updated dependencies [4a84d75]
- Updated dependencies [c7ecb73]
  - @tropicalhub/kit-realtime@0.2.3

## 0.1.3

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).
- Updated dependencies
  - @tropicalhub/kit-realtime@0.2.2

## 0.1.2

### Patch Changes

- New README and metadata
- Updated dependencies
  - @tropicalhub/kit-realtime@0.2.1

## 0.1.1

### Patch Changes

- Updated dependencies
  - @tropicalhub/kit-realtime@0.2.0
