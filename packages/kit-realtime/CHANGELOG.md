# @tropicalhub/kit-realtime

## 0.3.2

### Patch Changes

- Published from GitHub Actions with npm provenance, so the origin of the package can be verified. No change in behaviour.

## 0.3.1

### Patch Changes

- a9547cf: Fixed: with `sweepWindowSeconds` above 120, the hub forgot which rows it had delivered while the sweep was still reading them, so every event went out again two minutes later and an `accessChanged` closed the same connections again. The memory of delivered ids now always outlasts the window.
- fa4d7a8: Fixed: when a channel name fitted two declarations (`room:<key>` public and `room:<key>-staff` for administrators, with a key shape that allows the dash), the one declared first decided who could subscribe, so the wider rule could open the narrower channel. The longest prefix plus suffix now wins, whatever the order. Applications whose formats do not overlap see no change; with overlapping formats, a key of the wider format that ends like the narrower one is now authorised by the narrower rule.
- d68d86d: Fixed: when a client resumed after more than two minutes away (or right after the hub restarted), the old events replayed to it were also published to every other subscriber of the channel. A screen that had just read its state received past events as if they were new. Old rows now go only to the client that missed them.
- d539437: Fixed: `readTimeoutMs` did not cover the reads of a subscription. When the database hung on one, the client kept an open socket (so it did not poll) on a channel that never went live. It now gets `unavailable` after the timeout, and kit-realtime-client asks again.
- 89561de: Fixed: `appendEvent` with a string payload that is not JSON stored the row and then threw, and that row made the sweep and every new handshake fail (503) until it left the window. A text payload is now read back as it was written.

## 0.3.0

### Minor Changes

- 90838df: Access that changes is applied at once: `accessChanged([personId])`, written to the outbox in the transaction of the change, closes the connections of those people (`CloseCode.AccessChanged`) so that the session, the administrator flag and every channel are authorized again. Fixed: handshakes that arrive together no longer slip past `maxConnections` and `maxConnectionsPerIp`; a channel name is normalised when it is built, so a UUID in capitals no longer listens to a channel nobody writes to, and the hub refuses such a name (`forbidden`) instead of accepting a subscription that never hears; leaving a channel and asking for it again is no longer undone by a late failure of the first request. `limits.maxSubscriptionsPerConnection` (default 16, as before) replaces the fixed cap, and the default burst follows it.
- bf1b12b: A connection no longer keeps hearing after the person loses access, until the next session check. `hub.disconnect({ userId })` or `hub.disconnect({ sessionId })` closes those sockets on the spot with `CloseCode.SessionEnded` (and a handshake that was being authenticated is closed as it opens), and `hub.revalidate({ userId })` asks `canSubscribe` again of their live subscriptions: the ones no longer allowed are dropped and answered `forbidden`, the others are left as they were, with no event missed. Call them after the commit that took the access away; they act on one instance only, so with several the call must reach all of them (`accessChanged` already does through the outbox). `revalidate` takes `{ isAdmin }` as a second argument for a change of the administrator flag.

### Patch Changes

- bfdd72d: Fixed: after a time with nobody connected, the events of the last seconds are no longer published as news to whoever arrives first, and an access change made before the person signed in no longer closes their connection. A row that commits after others with a higher id now reaches who was away at that moment and resumes. More than 1000 rows in the sweep window are all read (`readRecent` takes the last id of the page before; an outbox without it keeps working with one page). The cursor of a first subscription is the last id that is committed (`position()` answers it as `newest`), no longer one that may belong to a transaction still open, on this instance or on another. A resume that would not fit in `backpressureBytes` says `resync` instead of closing the socket over and over, and the hub goes on following the outbox for `sweepWindowSeconds` after the last one leaves. No read of the outbox is waited for longer than `readTimeoutMs` (5 s): the first handshakes then get a 503 and try again, reported as `realtime_catch_up_failed`, and a sweep that hangs no longer stops the next ones or `stop()`.

## 0.2.3

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- c7ecb73: README: a Performance section with measured numbers (throughput, latency or per-call overhead, and gzip size), the machine, the command to reproduce and the limits of each number.

## 0.2.2

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).

## 0.2.1

### Patch Changes

- New README and metadata

## 0.2.0

### Minor Changes

- Gaps found while adopting the kit in a real project; no breaking change.

  - Resume no longer delivers an event twice: rows replayed by `hub.subscribe` are marked as seen, so a later sweep does not publish them again. Projects that worked around it by calling `hub.ingest` on replayed rows can remove the workaround.
  - `KEY_SHAPES.identifier` (letters, digits, dash, underscore, up to 64) for alphanumeric keys such as order numbers.
  - `Principal.sessionId` accepts `string | number`; the hub normalizes to string, so `checkSessions` always receives and returns strings.
  - The `checkSessions` contract (batch of distinct ids every `sessionCheckMs`, return the alive ones, the right place to refresh `last_seen_at` in one statement) is documented and pinned by a test.
