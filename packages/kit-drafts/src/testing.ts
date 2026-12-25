// What a test of an application or of a store of your own needs: a clock that moves by hand, an account and a network that fail when
// you say, and the rules every storage and every repository must keep.
import { describe, expect, test } from "bun:test";
import type { Clock } from "./clock.ts";
import type { DraftAccount, DraftStorage, KeptDraft } from "./draft-store.ts";
import type { Fetch } from "./http.ts";
import type { OutboxEntry, OutboxStorage } from "./outbox.ts";
import type { Draft } from "./protocol.ts";
import { newerDraft } from "./reconcile.ts";
import type { DraftRepository } from "./repository.ts";

export { memoryDraftStorage, memoryOutboxStorage } from "./memory.ts";
export { createMemoryDraftRepository } from "./memory-repository.ts";

/** A clock that only moves when the test says: `advance` runs the timers that fall due, in order. */
export interface FakeClock extends Clock {
  /** Moves time forward and runs, in order, what was due on the way. */
  advance(ms: number): void;
  /** How many timers wait. */
  pending(): number;
}

export function createFakeClock(start = "2026-12-20T12:00:00.000Z"): FakeClock {
  let at = Date.parse(start);
  let nextId = 0;
  const timers = new Map<number, { due: number; run: () => void }>();
  return {
    now: () => new Date(at).toISOString(),
    schedule(run, ms) {
      const id = nextId++;
      timers.set(id, { due: at + ms, run });
      return () => void timers.delete(id);
    },
    advance(ms) {
      const end = at + ms;
      for (;;) {
        const [id, next] = [...timers.entries()].toSorted(
          ([, one], [, other]) => one.due - other.due,
        )[0] ?? [-1, null];
        if (!next || next.due > end) break;
        timers.delete(id);
        at = Math.max(at, next.due);
        next.run();
      }
      at = end;
    },
    pending: () => timers.size,
  };
}

/** The account of a test, with the rule of the server: the newer draft stays. `isOnline` false makes every call fail as offline. */
export function createFakeDraftAccount(): DraftAccount & {
  kept: Map<string, Draft>;
  isOnline: boolean;
} {
  const kept = new Map<string, Draft>();
  const account = {
    kept,
    isOnline: true,
    async list() {
      if (!account.isOnline) throw new Error("offline");
      return [...kept.values()].map((draft) => structuredClone(draft));
    },
    async put(draft: Draft) {
      if (!account.isOnline) throw new Error("offline");
      const winner = newerDraft(kept.get(draft.key) ?? null, draft) ?? draft;
      kept.set(draft.key, structuredClone(winner));
      return structuredClone(winner);
    },
    async remove(key: string) {
      if (!account.isOnline) throw new Error("offline");
      kept.delete(key);
    },
  };
  return account;
}

/** A network between a client and the routes of `createDraftRoutes` (or any handler of a Request) that fails when the test says. */
export interface TestNetwork {
  fetch: Fetch;
  /** False: every call fails before it leaves, as a browser without connection does. */
  isOnline: boolean;
  /** True: the server takes the call and does its work, and the answer is lost on the way back. */
  loseAnswers: boolean;
  /** What reached the server, in order, with the idempotency key it carried. */
  received: { method: string; path: string; idempotencyKey: string | null }[];
}

export function createTestNetwork(
  handle: (request: Request) => Promise<Response | null> | Response | null,
  origin = "http://app.test",
): TestNetwork {
  const network: TestNetwork = {
    isOnline: true,
    loseAnswers: false,
    received: [],
    async fetch(input, init) {
      if (!network.isOnline) throw new TypeError("Failed to fetch");
      const request = new Request(new URL(input, origin), init);
      network.received.push({
        method: request.method,
        path: new URL(request.url).pathname,
        idempotencyKey: request.headers.get("idempotency-key"),
      });
      const response = (await handle(request)) ?? new Response(null, { status: 404 });
      if (network.loseAnswers) throw new TypeError("Failed to fetch");
      return response;
    },
  };
  return network;
}

/** The rules every browser storage must keep: what is written is read back, by key, and clearing leaves nothing. */
export function runDraftStorageConformance(
  name: string,
  setup: () => Promise<{ drafts: DraftStorage; outbox: OutboxStorage }>,
  options: { skip?: boolean } = {},
): void {
  const suite = options.skip ? describe.skip : describe;
  const draft = (key: string, text: string): KeptDraft => ({
    key,
    values: { text, nested: { list: [1, 2, null] } },
    base: null,
    savedAt: "2026-12-20T12:00:00.000Z",
    isRemoved: false,
    isSynced: false,
    refusal: null,
  });
  const entry = (id: string): OutboxEntry => ({
    id,
    draftKey: `note:${id}`,
    label: "A note",
    place: "/notes",
    requests: [{ method: "POST", path: "/notes", body: { id } }],
    sentCount: 0,
    queuedAt: "2026-12-20T12:00:00.000Z",
    keepsDraft: false,
  });
  suite(`draft storage conformance: ${name}`, () => {
    test("a draft written is read back as it was, written again it is replaced, and removed it is gone", async () => {
      const { drafts } = await setup();
      await drafts.write(draft("note:new", "first"));
      await drafts.write(draft("comment:new", "other"));
      await drafts.write(draft("note:new", "second"));
      const read = await drafts.readAll();
      expect(read.toSorted((one, other) => one.key.localeCompare(other.key))).toEqual([
        draft("comment:new", "other"),
        draft("note:new", "second"),
      ]);
      await drafts.remove("note:new");
      expect((await drafts.readAll()).map(({ key }) => key)).toEqual(["comment:new"]);
      await drafts.remove("note:new");
    });

    test("the queue keeps its entries by id, and clearing empties drafts and queue", async () => {
      const { drafts, outbox } = await setup();
      await outbox.write(entry("a"));
      await outbox.write({ ...entry("b"), sentCount: 1 });
      await outbox.write({ ...entry("a"), label: "Changed" });
      const read = (await outbox.readAll()).toSorted((one, other) =>
        one.id.localeCompare(other.id),
      );
      expect(read.map(({ id, label, sentCount }) => [id, label, sentCount])).toEqual([
        ["a", "Changed", 0],
        ["b", "A note", 1],
      ]);
      await outbox.remove("a");
      expect((await outbox.readAll()).map(({ id }) => id)).toEqual(["b"]);
      await drafts.write(draft("note:new", "x"));
      await Promise.all([drafts.clear(), outbox.clear()]);
      expect(await drafts.readAll()).toEqual([]);
      expect(await outbox.readAll()).toEqual([]);
    });
  });
}

/**
 * The rules every repository of the account must keep. `setup` gives a clean one and how to make a draft of it past its time.
 * Run it against the repository of your own; the memory and Postgres ones run it here.
 */
export function runDraftRepositoryConformance(
  name: string,
  setup: () => Promise<{
    repository: DraftRepository;
    expire: (ownerId: string, key: string) => Promise<void>;
  }>,
  options: { skip?: boolean } = {},
): void {
  const suite = options.skip ? describe.skip : describe;
  const at = (minute: number) => `2026-12-20T10:${String(minute).padStart(2, "0")}:00.000Z`;
  const input = (text: string, savedAt: string, base: Record<string, unknown> | null = null) => ({
    values: { text },
    base,
    savedAt,
  });
  suite(`draft repository conformance: ${name}`, () => {
    test("a draft is reached only by its owner: for anybody else its key does not exist", async () => {
      const { repository } = await setup();
      await repository.put("ana", "note:new", input("mine", at(0)));
      expect((await repository.list("ana")).map(({ key }) => key)).toEqual(["note:new"]);
      expect(await repository.list("bia")).toEqual([]);
      expect(await repository.find("bia", "note:new")).toBeNull();
      expect(await repository.remove("bia", "note:new")).toBe(false);
      // The same key written by somebody else is another draft.
      await repository.put("bia", "note:new", input("hers", at(1)));
      expect((await repository.find("ana", "note:new"))?.values).toEqual({ text: "mine" });
      expect(await repository.remove("ana", "note:new")).toBe(true);
      expect(await repository.remove("ana", "note:new")).toBe(false);
      expect((await repository.find("bia", "note:new"))?.values).toEqual({ text: "hers" });
    });

    test("the newer draft stays, whatever order the writes arrive in", async () => {
      const { repository } = await setup();
      await repository.put("ana", "note:new", input("newer", at(10)));
      const late = await repository.put("ana", "note:new", input("older", at(9)));
      expect(late.values).toEqual({ text: "newer" });
      expect(Date.parse(late.savedAt)).toBe(Date.parse(at(10)));
      const next = await repository.put("ana", "note:new", input("newest", at(11)));
      expect(next.values).toEqual({ text: "newest" });
      expect((await repository.find("ana", "note:new"))?.values).toEqual({ text: "newest" });
    });

    test("what was written comes back as it was: nested values, the base of a change, and nothing else", async () => {
      const { repository } = await setup();
      const values = { text: "a", tags: ["x", "y"], nested: { n: 1, none: null }, flag: false };
      const base = { text: "", tags: [] };
      const put = await repository.put("ana", "note:abc-123.v2:part-1", {
        values,
        base,
        savedAt: at(0),
      });
      expect(put).toEqual({ key: "note:abc-123.v2:part-1", values, base, savedAt: put.savedAt });
      expect(Date.parse(put.savedAt)).toBe(Date.parse(at(0)));
      const read = await repository.find("ana", "note:abc-123.v2:part-1");
      expect(read?.values).toEqual(values);
      expect(read?.base).toEqual(base);
      const created = await repository.put("ana", "note:new", input("x", at(1)));
      expect(created.base).toBeNull();
    });

    test("text a database may refuse (a NUL, half an emoji) is kept, with the rest of the draft whole", async () => {
      const { repository } = await setup();
      const values = { text: "a\0b\ud83d", other: "caf\u00e9 \ud83d\ude00 \\u0000" };
      await repository.put("ana", "note:new", { values, base: values, savedAt: at(0) });
      const read = await repository.find("ana", "note:new");
      expect(read?.values.other).toBe(values.other);
      expect(String(read?.values.text)).toMatch(/^a.b.$/su);
    });

    test("a clock ahead of the server counts as now, so its drafts do not win forever", async () => {
      const { repository } = await setup();
      const future = new Date(Date.now() + 3_600_000).toISOString();
      const put = await repository.put("ana", "note:new", input("from the future", future));
      expect(Date.parse(put.savedAt)).toBeLessThanOrEqual(Date.now() + 5_000);
      const soon = new Date(Date.now() + 60_000).toISOString();
      const next = await repository.put("ana", "note:new", input("after", soon));
      expect(next.values).toEqual({ text: "after" });
    });

    test("a draft past its time is not there, a write brings it back with a new life, and purge takes the rest", async () => {
      const { repository, expire } = await setup();
      await repository.put("ana", "note:new", input("old", at(30)));
      await repository.put("ana", "other:new", input("kept", at(31)));
      await expire("ana", "note:new");
      expect(await repository.find("ana", "note:new")).toBeNull();
      expect((await repository.list("ana")).map(({ key }) => key)).toEqual(["other:new"]);
      expect(await repository.purge()).toBe(1);
      expect(await repository.purge()).toBe(0);
      await repository.put("ana", "note:new", input("old again", at(30)));
      await expire("ana", "note:new");
      // Even a write older than the one that expired is taken: nothing alive is being undone.
      const again = await repository.put("ana", "note:new", input("again", at(1)));
      expect(again.values).toEqual({ text: "again" });
      expect((await repository.find("ana", "note:new"))?.values).toEqual({ text: "again" });
    });

    test("the list has the last written first, and writes at the same moment end with one draft", async () => {
      const { repository } = await setup();
      await repository.put("ana", "a:new", input("a", at(1)));
      await repository.put("ana", "b:new", input("b", at(3)));
      await repository.put("ana", "c:new", input("c", at(2)));
      expect((await repository.list("ana")).map(({ key }) => key)).toEqual([
        "b:new",
        "c:new",
        "a:new",
      ]);
      await Promise.all(
        [1, 2, 3, 4, 5, 6].map((minute) =>
          repository.put("ana", "race:new", input(`v${minute}`, at(minute))),
        ),
      );
      expect((await repository.find("ana", "race:new"))?.values).toEqual({ text: "v6" });
    });
  });
}
