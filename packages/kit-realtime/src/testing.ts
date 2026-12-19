import { describe, expect, test } from "bun:test";
import type { ChannelRegistry, Viewer } from "./channels.ts";
import type { Outbox } from "./outbox.ts";

// Conformance suites exported for consumers: the channel authorization matrix and the outbox contract.

export interface ChannelFixture {
  /** The kind of channel (`order`). Every declared kind needs a fixture, or the suite fails: a channel never goes untested. */
  kind: string;
  /** A key of something that exists. For `token` and `owner*` channels. */
  existingKey?: string;
  /** For `owner`, `owner_or_admin` and `same_user`: the person who owns `existingKey` (for `same_user`, the key is this id). */
  ownerId?: string | number;
  /** For `owner*`: a person who exists but does not own it. */
  otherUserId?: string | number;
  /** A well-formed key of something that does not exist: must be refused exactly like a forbidden one. */
  missingKey?: string;
}

const anonymous: Viewer = { userId: null, isAdmin: false };

/**
 * The authorization matrix, generated from what each channel declares: for each kind, who may subscribe (owner, other person,
 * anonymous, administrator) and that a thing that does not exist is refused the same as one that is not yours.
 */
export function runChannelAuthorizationMatrix(
  registry: ChannelRegistry,
  fixtures: readonly ChannelFixture[],
): void {
  describe("channel authorization matrix", () => {
    test("every declared kind has a fixture", () => {
      const covered = new Set(fixtures.map((fixture) => fixture.kind));
      expect(registry.kinds().filter((kind) => !covered.has(kind))).toEqual([]);
    });
    for (const fixture of fixtures) {
      const declaration = registry.declaration(fixture.kind);
      describe(`${fixture.kind} (${declaration?.authorize.by ?? "undeclared"})`, () => {
        const allowed = (viewer: Viewer, key: string) =>
          registry.canSubscribe(viewer, { kind: fixture.kind, key });
        const owner: Viewer = { userId: fixture.ownerId ?? null, isAdmin: false };
        const other: Viewer = { userId: fixture.otherUserId ?? "other-user", isAdmin: false };
        const admin: Viewer = { userId: "admin-user", isAdmin: true };
        const key = fixture.existingKey ?? String(fixture.ownerId ?? "");
        test("the matrix", async () => {
          if (!declaration)
            throw new Error(`fixture for "${fixture.kind}" but no such channel is declared`);
          switch (declaration.authorize.by) {
            case "public":
              expect(await allowed(anonymous, key)).toBe(true);
              break;
            case "token":
              expect(await allowed(anonymous, key)).toBe(true);
              expect(await allowed(other, key)).toBe(true);
              if (fixture.missingKey)
                expect(await allowed(anonymous, fixture.missingKey)).toBe(false);
              else
                throw new Error(
                  `"${fixture.kind}": give a missingKey: a token channel must refuse a made-up key`,
                );
              break;
            case "same_user":
              expect(await allowed(owner, String(fixture.ownerId))).toBe(true);
              expect(await allowed(other, String(fixture.ownerId))).toBe(false);
              expect(await allowed(anonymous, String(fixture.ownerId))).toBe(false);
              expect(await allowed(admin, String(fixture.ownerId))).toBe(false);
              break;
            case "owner":
              expect(await allowed(owner, key)).toBe(true);
              expect(await allowed(other, key)).toBe(
                declaration.authorize.open ? await declaration.authorize.open(key) : false,
              );
              if (!declaration.authorize.open) expect(await allowed(anonymous, key)).toBe(false);
              if (fixture.missingKey) expect(await allowed(owner, fixture.missingKey)).toBe(false);
              break;
            case "owner_or_admin":
              expect(await allowed(owner, key)).toBe(true);
              expect(await allowed(other, key)).toBe(false);
              expect(await allowed(anonymous, key)).toBe(false);
              expect(await allowed(admin, key)).toBe(true);
              break;
            case "admin":
              expect(await allowed(admin, key || "1")).toBe(true);
              expect(await allowed(other, key || "1")).toBe(false);
              expect(await allowed(anonymous, key || "1")).toBe(false);
              break;
          }
        });
      });
    }
  });
}

/** The outbox contract: run it on every implementation (memory, Postgres) so the hub can trust either. */
export function runOutboxConformance(
  name: string,
  make: () => Promise<Outbox>,
  skip = false,
): void {
  describe.skipIf(skip)(`outbox contract (${name})`, () => {
    test("append returns the row; ids grow; readById finds it and misses cleanly", async () => {
      const outbox = await make();
      const first = await outbox.append({ channel: "a:1", event: "changed", payload: { n: 1 } });
      const second = await outbox.append({ channel: "a:1", event: "changed" });
      expect(BigInt(second.id)).toBeGreaterThan(BigInt(first.id));
      expect(await outbox.readById(first.id)).toMatchObject({
        id: first.id,
        channel: "a:1",
        event: "changed",
        payload: { n: 1 },
      });
      expect(second.payload).toEqual({});
      expect(await outbox.readById("999999999")).toBeNull();
    });
    test("position and readChannelAfter: only that channel, only after the id, oldest first, capped", async () => {
      const outbox = await make();
      const rows = [];
      for (const channel of ["a:1", "b:1", "a:1", "a:1"])
        rows.push(await outbox.append({ channel, event: "e" }));
      const position = await outbox.position();
      expect(position.latest).toBe(rows[3]?.id as string);
      expect(position.oldest).toBe(rows[0]?.id as string);
      const after = await outbox.readChannelAfter("a:1", rows[0]?.id as string, 10);
      expect(after.map((row) => row.id)).toEqual([rows[2]?.id as string, rows[3]?.id as string]);
      expect(await outbox.readChannelAfter("a:1", rows[0]?.id as string, 1)).toHaveLength(1);
    });
    test("readRecent returns the latest rows and trim removes old ones", async () => {
      const outbox = await make();
      await outbox.append({ channel: "a:1", event: "e" });
      expect((await outbox.readRecent(60)).length).toBeGreaterThanOrEqual(1);
      expect(await outbox.trim(3600)).toBe(0);
      expect((await outbox.readRecent(60)).length).toBeGreaterThanOrEqual(1);
    });
    test("readRecent goes on from where a page ended", async () => {
      const outbox = await make();
      const first = await outbox.append({ channel: "a:1", event: "e" });
      const second = await outbox.append({ channel: "a:1", event: "e" });
      const page = await outbox.readRecent(60, first.id);
      expect(page.map((row) => row.id)).toEqual([second.id]);
      expect(await outbox.readRecent(60, second.id)).toEqual([]);
    });
    test("listen is told the id of a committed row", async () => {
      const outbox = await make();
      if (!outbox.listen) return;
      const heard: string[] = [];
      const subscription = await outbox.listen((id) => heard.push(id));
      const row = await outbox.append({ channel: "a:1", event: "e" });
      for (let attempt = 0; attempt < 50 && heard.length === 0; attempt++) await Bun.sleep(20);
      await subscription.unlisten();
      expect(heard).toContain(row.id);
    });
  });
}
