import { describe, expect, test } from "bun:test";
import { createMemoryLedger, type CostLedger, type FeatureDefaults } from "./ledger.ts";
import { createPostgresLedger, fromBunSql, type Transactional } from "./postgres.ts";

const defaults: FeatureDefaults = {
  enabled: true,
  monthlyCeilingUsdMicros: 1_000,
  scopeCeilingUsdMicros: 600,
  subjectHourlyLimit: 2,
  subjectDailyLimit: 3,
};
const reserve = (
  ledger: CostLedger,
  reference: string,
  extra: Partial<Parameters<CostLedger["reserve"]>[0]> = {},
) =>
  ledger.reserve({
    featureKey: "feature",
    reference,
    scope: null,
    subject: null,
    model: "m",
    estimatedMicros: 400,
    requireEnabled: true,
    ...extra,
  });

// One contract, two implementations: the same expectations run on memory and on a real Postgres (when TEST_DATABASE_URL is set).
function contract(name: string, make: () => Promise<CostLedger>, skip = false) {
  describe.skipIf(skip)(`cost ledger (${name})`, () => {
    const fresh = async () => {
      const ledger = await make();
      await ledger.ensure("feature", defaults);
      return ledger;
    };
    test("reserves, refuses past the monthly ceiling and frees room when settled lower", async () => {
      const ledger = await fresh();
      const first = await reserve(ledger, "a");
      expect(first.ok).toBe(true);
      expect(await reserve(ledger, "b")).toEqual({ ok: true, usageId: expect.any(String) });
      expect(await reserve(ledger, "c")).toEqual({ ok: false, reason: "monthly" });
      if (first.ok)
        await ledger.settle(first.usageId, {
          outcome: "ok",
          inputTokens: 1,
          outputTokens: 1,
          costUsdMicros: 100,
        });
      expect((await reserve(ledger, "d")).ok).toBe(true);
    });
    test("the same reference never reserves twice, and settling twice changes nothing", async () => {
      const ledger = await fresh();
      const first = await reserve(ledger, "a");
      expect(await reserve(ledger, "a")).toEqual({ ok: false, reason: "duplicate" });
      if (!first.ok) throw new Error("reserve failed");
      await ledger.settle(first.usageId, {
        outcome: "ok",
        inputTokens: 1,
        outputTokens: 1,
        costUsdMicros: 50,
      });
      await ledger.settle(first.usageId, {
        outcome: "failed",
        inputTokens: 1,
        outputTokens: 1,
        costUsdMicros: 999,
      });
      expect(await ledger.monthSpentMicros("feature")).toBe(50);
    });
    test("a scope has its own ceiling and a subject its own allowance", async () => {
      const ledger = await fresh();
      expect((await reserve(ledger, "a", { scope: "chat-1", estimatedMicros: 300 })).ok).toBe(true);
      expect(await reserve(ledger, "b", { scope: "chat-1", estimatedMicros: 400 })).toEqual({
        ok: false,
        reason: "scope",
      });
      expect((await reserve(ledger, "c", { scope: "chat-2", estimatedMicros: 100 })).ok).toBe(true);
      const limited = await fresh();
      for (const reference of ["x1", "x2"])
        expect((await reserve(limited, reference, { subject: "p", estimatedMicros: 1 })).ok).toBe(
          true,
        );
      expect(await reserve(limited, "x3", { subject: "p", estimatedMicros: 1 })).toEqual({
        ok: false,
        reason: "rate_limited",
      });
    });
    test("disabled refuses unless it is a probe; update changes the switch; ensure never overwrites", async () => {
      const ledger = await fresh();
      await ledger.update("feature", { enabled: false, model: "m2" });
      await ledger.ensure("feature", { ...defaults, enabled: true });
      expect(await ledger.getSwitch("feature")).toMatchObject({ enabled: false, model: "m2" });
      expect(await reserve(ledger, "a")).toEqual({ ok: false, reason: "disabled" });
      expect((await reserve(ledger, "p", { requireEnabled: false })).ok).toBe(true);
      await ledger.update("feature", { model: null });
      expect((await ledger.getSwitch("feature"))?.model).toBeNull();
    });
    test("update with an expected lock version applies once and then reports a conflict", async () => {
      const ledger = await fresh();
      const before = await ledger.getSwitch("feature");
      expect(before?.lockVersion).toBe(0);
      expect(await ledger.update("feature", { model: "m2" }, { expectedLockVersion: 0 })).toEqual({
        ok: true,
        lockVersion: 1,
      });
      expect(await ledger.update("feature", { model: "m3" }, { expectedLockVersion: 0 })).toEqual({
        ok: false,
        reason: "conflict",
      });
      expect((await ledger.getSwitch("feature"))?.model).toBe("m2");
      expect(await ledger.update("feature", { enabled: false })).toEqual({
        ok: true,
        lockVersion: 2,
      });
      expect(await ledger.update("missing", { enabled: false })).toEqual({
        ok: false,
        reason: "not_found",
      });
    });
    test("callsToday counts this feature's calls of the current day, any outcome", async () => {
      const ledger = await fresh();
      expect(await ledger.callsToday("feature")).toBe(0);
      await reserve(ledger, "a", { estimatedMicros: 1 });
      await reserve(ledger, "b", { estimatedMicros: 1 });
      await reserve(ledger, "p", { estimatedMicros: 1, requireEnabled: false });
      expect(await ledger.callsToday("feature")).toBe(3);
      expect(await ledger.callsToday("other")).toBe(0);
    });
    test("detach clears scope and subject of an erased owner but keeps the spend", async () => {
      const ledger = await fresh();
      await reserve(ledger, "a", { scope: "chat-1", subject: "p1", estimatedMicros: 100 });
      await reserve(ledger, "b", { scope: "chat-2", subject: "p1", estimatedMicros: 100 });
      await reserve(ledger, "c", { scope: "chat-3", subject: "p2", estimatedMicros: 100 });
      expect(await ledger.detach({ subject: "p1" })).toBe(2);
      expect(await ledger.detach({ scope: "chat-3" })).toBe(1);
      expect(await ledger.detach({ scope: "chat-3" })).toBe(0);
      expect(await ledger.monthSpentMicros("feature")).toBe(300);
      // p1 had used its hourly allowance (2); once detached the erased calls no longer count
      expect((await reserve(ledger, "d", { subject: "p1", estimatedMicros: 1 })).ok).toBe(true);
      // chat-3 no longer carries its 100: a fresh chat-3 can spend the whole scope ceiling
      expect((await reserve(ledger, "e", { scope: "chat-3", estimatedMicros: 600 })).ok).toBe(true);
    });
    test("two workers racing for the last room: only one gets it", async () => {
      const ledger = await fresh();
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          reserve(ledger, `race-${index}`, { estimatedMicros: 400 }),
        ),
      );
      expect(results.filter((result) => result.ok)).toHaveLength(2);
    });
  });
}

contract("memory", async () => createMemoryLedger());

const url = Bun.env.TEST_DATABASE_URL;
const sql = url ? new Bun.SQL(url) : undefined;
contract(
  "postgres",
  async () => {
    if (!sql) throw new Error("no database");
    await sql.unsafe(await Bun.file(new URL("../sql/ai-ledger.sql", import.meta.url)).text());
    await sql.unsafe("TRUNCATE ai_features, ai_usage");
    return createPostgresLedger(fromBunSql(sql));
  },
  !url,
);

describe.skipIf(!url)("a scope shared by two features (postgres)", () => {
  test("two features racing for the last room of the scope: only one gets it", async () => {
    if (!sql) throw new Error("no database");
    const pool = fromBunSql(sql);
    await sql.unsafe(await Bun.file(new URL("../sql/ai-ledger.sql", import.meta.url)).text());
    await sql.unsafe("TRUNCATE ai_features, ai_usage");
    const reached = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    // The first feature stops between its check of the scope and its insert.
    const paused: Transactional = {
      ...pool,
      transaction: (run) =>
        pool.transaction((tx) =>
          run({
            query: async (text, params) => {
              if (text.includes("INSERT INTO ai_usage")) {
                reached.resolve();
                await released.promise;
              }
              return tx.query(text, params);
            },
          }),
        ),
    };
    const slow = createPostgresLedger(paused);
    const quick = createPostgresLedger(pool);
    for (const key of ["one", "two"]) await quick.ensure(key, defaults);
    const first = reserve(slow, "a", { featureKey: "one", scope: "chat", estimatedMicros: 400 });
    await reached.promise;
    let isDone = false;
    const second = reserve(quick, "b", {
      featureKey: "two",
      scope: "chat",
      estimatedMicros: 400,
    }).finally(() => {
      isDone = true;
    });
    const isWaiting = async () =>
      (await sql`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`).length > 0;
    while (!isDone && !(await isWaiting())) await Bun.sleep(5);
    released.resolve();
    expect((await first).ok).toBe(true);
    expect(await second).toEqual({ ok: false, reason: "scope" });
  });
});

describe.skipIf(!url)("ledger upgrade from a table without lock_version", () => {
  test("running the shipped sql adds the column once and keeps existing switches", async () => {
    if (!sql) throw new Error("no database");
    const script = await Bun.file(new URL("../sql/ai-ledger.sql", import.meta.url)).text();
    await sql.unsafe("DROP TABLE IF EXISTS ai_features, ai_usage");
    await sql.unsafe(script);
    await sql.unsafe("ALTER TABLE ai_features DROP COLUMN lock_version");
    await sql.unsafe("INSERT INTO ai_features (key, enabled) VALUES ('old', true)");
    await sql.unsafe(script);
    await sql.unsafe(script);
    const ledger = createPostgresLedger(fromBunSql(sql));
    expect(await ledger.getSwitch("old")).toMatchObject({ enabled: true, lockVersion: 0 });
  });
});
