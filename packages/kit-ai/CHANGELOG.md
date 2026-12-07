# @tropicalhubtech/kit-ai

## 0.2.0

### Minor Changes

- Gaps found while adopting the kit in a real project.

  - `createFakeProvider({ respond })`: default response when nothing is scripted.
  - `HistoryTurn<Data>` with `data`, threaded through `defineAssistant`, `answer` and `buildPrompt` (new `History` type parameter), so consumers need no casts.
  - `scrubPersonalData` options `replacement` and `patterns` (extra patterns run first).
  - `CostLedger.update(key, patch, { expectedLockVersion })` with optimistic locking, `FeatureSwitch.lockVersion`, and `CostLedger.callsToday(key)` for admin screens.
  - `AbuseSuiteOptions.startEnabled`.
  - `CostLedger.detach({ scope, subject })` detaches usage rows when an owner is erased (LGPD), keeping the cost in the month total.

  Migration notes (breaking for custom ledgers and callers of `update`):

  - Apply `sql/ai-ledger.sql` again: it adds `ai_features.lock_version integer NOT NULL DEFAULT 0` (additive, idempotent). A table altered by your own migration keeps working if the column is numeric.
  - `update` now returns `{ ok: true, lockVersion } | { ok: false, reason: "not_found" | "conflict" }` instead of nothing.
  - Custom `CostLedger` implementations must add `callsToday` and `detach`; `FeatureSwitch` has the new `lockVersion`.
