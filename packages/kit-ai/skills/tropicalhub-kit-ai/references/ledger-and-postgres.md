# Cost ledger, admin switch and Postgres

## What the ledger does

Money is **millionths of a US dollar** (integers). `answer` calls `reserve` (a worst-case estimate, atomically per feature key), then `settle` with the real cost. Ceilings are compared against reserved plus settled, so a call in flight already counts. Refusals map to codes: `disabled`, `monthly` and `scope` (both `budget`), `rate_limited`, `duplicate`.

Checks in `reserve`, in order: switch exists and is enabled, monthly ceiling, scope ceiling (only when `scope` is not null), per-subject hourly and daily limits (only when `subject` is not null), duplicate `reference`.

## The admin switch

Each assistant key has one row: `enabled`, `model` (null means the provider default), `monthlyCeilingUsdMicros`, `scopeCeilingUsdMicros`, `subjectHourlyLimit`, `subjectDailyLimit`, `lockVersion`. An admin screen reads and writes it through the ledger, never through the declaration:

```ts
import type { CostLedger } from "@tropicalhub/kit-ai";

export async function setEnabled(
  ledger: CostLedger,
  key: string,
  enabled: boolean,
): Promise<boolean> {
  const current = await ledger.getSwitch(key);
  if (!current) return false;
  const outcome = await ledger.update(
    key,
    { enabled },
    { expectedLockVersion: current.lockVersion },
  );
  return outcome.ok; // { ok: false, reason: "conflict" } when another admin saved first
}
```

`update` takes a partial patch. `model: null` resets to the provider default; leaving `model` out keeps it. Every applied change bumps `lockVersion`. `callsToday(key)` and `monthSpentMicros(key)` feed the admin screen.

## Postgres ledger

1. Apply the schema once (idempotent, safe to rerun on every deploy): `node_modules/@tropicalhub/kit-ai/sql/ai-ledger.sql`. It creates `ai_features` and `ai_usage` (unique index on `(feature_key, reference)`) and, for ledgers created before 0.2.0, adds `lock_version`. Run it before the first answer; the ledger does not create tables.
2. Build the ledger from a Bun `SQL` pool:

```ts
import { SQL } from "bun";
import { createPostgresLedger, fromBunSql } from "@tropicalhub/kit-ai/postgres";

const sql = new SQL(process.env.DATABASE_URL ?? "");
export const ledger = createPostgresLedger(fromBunSql(sql), { monthTimeZone: "America/New_York" });
```

3. Call `provisionAssistants(ledger, assistants)` at boot.

Details:

- Reservation runs in a transaction holding `pg_advisory_xact_lock` per feature key: two workers cannot both take the last cent. This serialises reservations per feature, which is fine for model-call rates.
- `monthTimeZone` is the IANA zone in which "the month" starts (match the invoice or statement of the provider). The memory ledger always uses UTC months.
- Tables carry no foreign key to your conversations or users on purpose: cost stays in the month's total when they are deleted.
- `detach({ scope })` or `detach({ subject })` clears those links on usage rows (LGPD or GDPR erasure) and keeps the cost. Pass at least one.
- The connection must support transactions (`sql.begin`); a pooler in statement mode breaks the advisory lock.

## Pricing

`createPricing({ prices })` maps a model id to `{ inputUsdMicrosPerMillionTokens, outputUsdMicrosPerMillionTokens }`. A model missing from `prices` is looked up in the kit's table of known prices; with neither it is refused (`UnknownPriceError`) unless `fallback: FALLBACK_PRICE` is given. `fake/...` models are free. The model lists of the catalog have their own table, `sql/ai-models.sql`. The reservation estimate counts one token per 3 characters on the way in and the whole `maxOutputTokens` on the way out, for each of `maxSteps` calls, adding room for 4 full-size (4000 character) tool results per extra step. Use `estimateLoopCostMicros(model, promptCharacters, maxOutputTokens, maxSteps, pricing)` to size ceilings. When the provider does not report usage, the cost is the estimate.

The Anthropic provider caches the prompt of a tool loop, and `runToolLoop` and `answer` charge it at the cache rates (`cacheReadUsdMicrosPerMillionTokens`, `cacheWriteUsdMicrosPerMillionTokens`, optional in a price; without them a read costs as input and a write 1.25 times the input). The reservation takes the write rate where it is dearer than the input. With a ledger of your own, pass the result of a call as the fourth argument of `pricing.costMicros`.

After a `timeout` or `invalid_response` from the provider the reserved estimate is kept (the model may have run); after `unavailable`, `refused`, `model_unknown` or `not_configured` the cost settles at zero.
