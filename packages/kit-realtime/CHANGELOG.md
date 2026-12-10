# @tropicalhub/kit-realtime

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
