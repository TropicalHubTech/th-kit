// Conformance suites: what every implementation of the session, and every store of connections, must keep. They use the test runner
// of Bun (`bun:test`), so this entry loads in Bun only; `./testing` has the fake and the world and loads anywhere.
import { describe, expect, test } from "bun:test";
import type { SlackSession } from "./client.ts";
import { isSlackError } from "./errors.ts";
import { emptyMarker } from "./reading.ts";

/** What a conversation of the conformance world looks like to an implementation. */
export interface ConformanceWorld {
  alice: SlackSession;
  bob: SlackSession;
  /** The clock of the world, in epoch ms (the fake's clock is not the machine's). */
  nowMs(): number;
  /** A public channel both are in. */
  publicChannel: string;
  /** A private channel only alice is in. */
  alicePrivate: string;
  /** Somebody says something, with no token. */
  say(input: {
    channel: string;
    as: "alice" | "bob";
    text: string;
    threadTs?: string;
  }): Promise<string>;
  /** A message that already existed, before anything was listening. */
  seedOld(input: {
    channel: string;
    as: "alice" | "bob";
    text: string;
    threadTs?: string;
  }): Promise<string>;
  /** Faults. An implementation that cannot inject them leaves these out and those tests are skipped. */
  faults?: {
    rateLimitNext(method: string, retryAfterSeconds: number): void;
    loseNextAnswer(method: string, options: { applied: boolean }): void;
    limitHistory(channel: string, messages: number): void;
  };
  cleanup?(): Promise<void>;
}

export type ConformanceSetup = () => Promise<ConformanceWorld>;

/** The rules of the session that every implementation (the fake, the client over HTTP, a wrapper) must keep. */
export function runSlackConformance(name: string, setup: ConformanceSetup): void {
  describe(`slack conformance: ${name}`, () => {
    async function scenario(body: (world: ConformanceWorld) => Promise<void>) {
      const world = await setup();
      try {
        await body(world);
      } finally {
        await world.cleanup?.();
      }
    }

    test("a read from a marker returns what is new, oldest first, and moves the marker only when it came whole", async () => {
      await scenario(async (world) => {
        const first = await world.seedOld({ channel: world.publicChannel, as: "bob", text: "one" });
        await world.seedOld({ channel: world.publicChannel, as: "alice", text: "two" });
        const read = await world.alice.read(world.publicChannel, { marker: emptyMarker() });
        expect(read.complete).toBe(true);
        expect(read.messages.map((message) => message.text)).toEqual(["one", "two"]);
        expect(read.messages[0]?.ts).toBe(first);
        expect(read.visibleTo).toEqual([world.alice.connection.id]);
        await world.seedOld({ channel: world.publicChannel, as: "bob", text: "three" });
        const next = await world.alice.read(world.publicChannel, { marker: read.marker });
        expect(next.messages.map((message) => message.text)).toEqual(["three"]);
      });
    });

    test("every page is read: a short page is not the end", async () => {
      await scenario(async (world) => {
        for (let index = 0; index < 7; index++)
          await world.seedOld({ channel: world.publicChannel, as: "bob", text: `m${index}` });
        const read = await world.alice.read(world.publicChannel, { pageSize: 3 });
        expect(read.messages.map((message) => message.text)).toEqual([
          "m0",
          "m1",
          "m2",
          "m3",
          "m4",
          "m5",
          "m6",
        ]);
        expect(read.complete).toBe(true);
      });
    });

    test("a cut read says so and does not move the marker past what it did not read", async () => {
      await scenario(async (world) => {
        for (let index = 0; index < 6; index++)
          await world.seedOld({ channel: world.publicChannel, as: "bob", text: `m${index}` });
        const cut = await world.alice.read(world.publicChannel, { pageSize: 2, maxPages: 1 });
        expect(cut.complete).toBe(false);
        expect(cut.cuts.map((entry) => entry.reason)).toEqual(["page_cap"]);
        expect(cut.marker.readUntil).toBeNull();
        const rest = await world.alice.read(world.publicChannel, {
          marker: cut.marker,
          pageSize: 2,
          maxPages: 10,
        });
        expect(rest.complete).toBe(true);
        const all = [...rest.messages, ...cut.messages].map((message) => message.text).sort();
        expect(all).toEqual(["m0", "m1", "m2", "m3", "m4", "m5"]);
        expect(rest.marker.readUntil).toBe(cut.messages.at(-1)?.ts ?? "");
      });
    });

    test("a reply to a message read earlier is found, even when the message had no replies yet", async () => {
      await scenario(async (world) => {
        const parent = await world.seedOld({
          channel: world.publicChannel,
          as: "bob",
          text: "question",
        });
        const first = await world.alice.read(world.publicChannel, { marker: emptyMarker() });
        // Every top-level message is followed, not only the ones that already had replies.
        expect(first.threads.tracked).toBe(1);
        await world.seedOld({ channel: world.publicChannel, as: "alice", text: "one more" });
        const reply = await world.seedOld({
          channel: world.publicChannel,
          as: "alice",
          text: "answer",
          threadTs: parent,
        });
        const second = await world.alice.read(world.publicChannel, { marker: first.marker });
        expect(second.messages.map((message) => message.ts)).toContain(reply);
        expect(second.threads.checked).toBeGreaterThanOrEqual(1);
        // The result says what it did not cover.
        expect(second.editsAndDeletions).toBe("not_covered");
        expect(second.threads.windowMs).toBeGreaterThan(0);
        const again = await world.alice.read(world.publicChannel, { marker: second.marker });
        expect(again.messages.map((message) => message.ts)).not.toContain(reply);
      });
    });

    test("another person's private channel is refused as not found, never read", async () => {
      await scenario(async (world) => {
        await world.seedOld({ channel: world.alicePrivate, as: "alice", text: "for alice only" });
        const own = await world.alice.read(world.alicePrivate);
        expect(own.messages).toHaveLength(1);
        await expect(world.bob.read(world.alicePrivate)).rejects.toMatchObject({
          kind: "not_found",
        });
        await expect(
          world.bob.thread(world.alicePrivate, own.messages[0]?.ts ?? ""),
        ).rejects.toMatchObject({ kind: "not_found" });
      });
    });

    test("text is escaped when sent, and a message can be edited, reacted to and deleted by its author only", async () => {
      await scenario(async (world) => {
        const sent = await world.alice.send({
          channel: world.publicChannel,
          text: "<!channel> a & b",
        });
        const read = await world.bob.read(world.publicChannel);
        expect(read.messages.find((message) => message.ts === sent.ts)?.text).toBe(
          "&lt;!channel&gt; a &amp; b",
        );
        await world.alice.edit({ channel: world.publicChannel, ts: sent.ts, text: "edited" });
        await expect(
          world.bob.edit({ channel: world.publicChannel, ts: sent.ts, text: "mine now" }),
        ).rejects.toMatchObject({ kind: "forbidden" });
        expect(
          await world.bob.react({ channel: world.publicChannel, ts: sent.ts, name: "eyes" }),
        ).toEqual({ alreadyDone: false });
        expect(
          await world.bob.react({ channel: world.publicChannel, ts: sent.ts, name: "eyes" }),
        ).toEqual({ alreadyDone: true });
        await world.alice.remove({ channel: world.publicChannel, ts: sent.ts });
        expect(
          (await world.alice.read(world.publicChannel)).messages.map((message) => message.ts),
        ).not.toContain(sent.ts);
      });
    });

    test("a channel the person cannot see answers like one that does not exist", async () => {
      await scenario(async (world) => {
        await expect(world.bob.conversation(world.alicePrivate)).rejects.toMatchObject({
          kind: "not_found",
        });
        await expect(
          world.bob.send({ channel: world.alicePrivate, text: "hello" }),
        ).rejects.toMatchObject({ kind: "not_found" });
      });
    });

    test("a file is uploaded, downloaded within its limit, and a larger one is refused", async () => {
      await scenario(async (world) => {
        const bytes = new TextEncoder().encode("hello file");
        await world.alice.upload({
          filename: "note.txt",
          bytes,
          channel: world.publicChannel,
          comment: "see file",
        });
        const read = await world.bob.read(world.publicChannel);
        const file = read.messages.at(-1)?.files[0];
        expect(file?.name).toBe("note.txt");
        const downloaded = await world.bob.download(file as NonNullable<typeof file>, {
          maxBytes: 1024,
        });
        expect(new TextDecoder().decode(downloaded.bytes)).toBe("hello file");
        await expect(
          world.bob.download(file as NonNullable<typeof file>, {
            maxBytes: 3,
          }),
        ).rejects.toMatchObject({ isTooLarge: true });
      });
    });

    test("a plan that hides old messages is reported as a plan limit", async () => {
      await scenario(async (world) => {
        if (!world.faults) return;
        for (let index = 0; index < 4; index++)
          await world.seedOld({ channel: world.publicChannel, as: "bob", text: `m${index}` });
        world.faults.limitHistory(world.publicChannel, 2);
        const read = await world.alice.read(world.publicChannel);
        expect(read.messages.map((message) => message.text)).toEqual(["m2", "m3"]);
        expect(read.cuts.map((entry) => entry.reason)).toContain("plan_limit");
      });
    });

    test("a 429 is waited for and the call goes through", async () => {
      await scenario(async (world) => {
        if (!world.faults) return;
        world.faults.rateLimitNext("conversations.history", 2);
        const read = await world.alice.read(world.publicChannel);
        expect(read.complete).toBe(true);
      });
    });

    test("a write whose answer is lost is unknown_outcome, never repeated, and can be settled by reading", async () => {
      await scenario(async (world) => {
        if (!world.faults) return;
        world.faults.loseNextAnswer("chat.postMessage", { applied: true });
        const afterTs = await world.alice.latestTs({ channel: world.publicChannel });
        let error: unknown;
        try {
          await world.alice.send({ channel: world.publicChannel, text: "did it arrive" });
        } catch (caught) {
          error = caught;
        }
        expect(isSlackError(error, "unknown_outcome")).toBe(true);
        const settled = await world.alice.findOwnMessage({
          channel: world.publicChannel,
          text: "did it arrive",
          afterTs,
        });
        expect(settled.status).toBe("found");
        const everything = await world.bob.read(world.publicChannel);
        expect(
          everything.messages.filter((message) => message.text === "did it arrive"),
        ).toHaveLength(1);
      });
    });
  });
}

const sample = (id: string, version: number, status: "active" | "paused" = "active") => ({
  id,
  appId: "A1",
  teamId: "T1",
  slackUserId: "UALICE",
  ownerId: "owner-alice",
  status,
  scopes: ["channels:history"],
  listening: { kinds: ["public_channel" as const] },
  createdAt: 1,
  version,
});

/**
 * What every `ConnectionStore` must keep for the kit's privacy rules to hold when two processes (or two requests) change one
 * connection at the same time. Run it against your own store: a store that fails one of these loses a pause, a narrowing of the
 * listening or a revocation without a sound.
 *
 * `makeStore` is called once per test and must return an EMPTY store (a new table, schema or database): a test that finds what
 * another left behind fails for the wrong reason. The suite needs no clock and no other capability; it does need a store on which
 * two calls can run at the same time (a pool of connections, not one serialized connection), or its races prove nothing.
 */
export function runConnectionStoreConformance(
  name: string,
  makeStore: () =>
    | Promise<import("./types.ts").ConnectionStore>
    | import("./types.ts").ConnectionStore,
): void {
  describe(`connection store conformance: ${name}`, () => {
    test("put creates only when nothing is stored, and then only from the version that is stored", async () => {
      const store = await makeStore();
      expect((await store.put(sample("c1", 1), null))?.version).toBe(1);
      expect(await store.put(sample("c1", 1), null)).toBeNull();
      expect((await store.put(sample("c1", 2, "paused"), 1))?.version).toBe(2);
      // Writing from a copy that is no longer current changes nothing.
      expect(await store.put(sample("c1", 2), 1)).toBeNull();
      expect((await store.get("c1"))?.status).toBe("paused");
      expect((await store.get("c1"))?.version).toBe(2);
    });

    test("of two writes from the same version exactly one wins, however they interleave", async () => {
      const store = await makeStore();
      await store.put(sample("c2", 1), null);
      const results = await Promise.all([
        store.put(sample("c2", 2, "paused"), 1),
        store.put({ ...sample("c2", 2), listening: { kinds: ["im"] } }, 1),
        store.put({ ...sample("c2", 2), scopes: [] }, 1),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    test("two creations of one id at the same time: exactly one wins", async () => {
      const store = await makeStore();
      const results = await Promise.all([
        store.put(sample("c2b", 1), null),
        store.put({ ...sample("c2b", 1), ownerId: "owner-bob" }, null),
      ]);
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    test("a removed connection does not come back from a write that was in flight", async () => {
      const store = await makeStore();
      await store.put(sample("c3", 1), null);
      await store.remove("c3");
      expect(await store.put(sample("c3", 2, "paused"), 1)).toBeNull();
      expect(await store.get("c3")).toBeNull();
      expect(await store.loadCredentials("c3")).toBeNull();
    });

    test("a version is never reused: a write from before a removal never matches what was created after it", async () => {
      const store = await makeStore();
      await store.put(sample("c3b", 1), null);
      await store.put(sample("c3b", 2), 1);
      // A writer read version 2, then the connection was removed and created again by somebody else.
      await store.remove("c3b");
      const created = await store.put({ ...sample("c3b", 1), ownerId: "owner-bob" }, null);
      expect(created?.version).toBeGreaterThan(2);
      await store.put(
        { ...sample("c3b", (created?.version ?? 0) + 1), ownerId: "owner-bob" },
        created?.version ?? 0,
      );
      expect(await store.put(sample("c3b", 3, "paused"), 2)).toBeNull();
      expect((await store.get("c3b"))?.ownerId).toBe("owner-bob");
    });

    test("remove takes the credentials with it, and an unknown id is not an error", async () => {
      const store = await makeStore();
      await store.put(sample("c4", 1), null);
      expect(await store.saveCredentials("c4", { userToken: "t", version: 1 }, null)).toBeTruthy();
      await store.remove("c4");
      await store.remove("never-there");
      expect(await store.loadCredentials("c4")).toBeNull();
    });

    test("credentials are written from the version that is stored, once", async () => {
      const store = await makeStore();
      expect(await store.saveCredentials("c5", { userToken: "a", version: 1 }, null)).toBeTruthy();
      expect(await store.saveCredentials("c5", { userToken: "b", version: 1 }, null)).toBeNull();
      expect(await store.saveCredentials("c5", { userToken: "c", version: 2 }, 1)).toBeTruthy();
      expect(await store.saveCredentials("c5", { userToken: "d", version: 2 }, 1)).toBeNull();
      expect((await store.loadCredentials("c5"))?.userToken).toBe("c");
    });

    test("credentials of a removed connection are not overwritten by a refresh that began before the removal", async () => {
      const store = await makeStore();
      await store.saveCredentials("c5b", { userToken: "old", version: 1 }, null);
      await store.remove("c5b");
      const created = await store.saveCredentials("c5b", { userToken: "new", version: 1 }, null);
      expect(created?.version).toBeGreaterThan(1);
      expect(await store.saveCredentials("c5b", { userToken: "stale", version: 2 }, 1)).toBeNull();
      expect((await store.loadCredentials("c5b"))?.userToken).toBe("new");
    });

    test("the lists name the connections of a workspace and of an owner", async () => {
      const store = await makeStore();
      await store.put(sample("c6", 1), null);
      await store.put(
        { ...sample("c7", 1), ownerId: "owner-bob", teamId: "T2", appId: "A2" },
        null,
      );
      expect((await store.listByTeam("A1", "T1")).map((item) => item.id)).toEqual(["c6"]);
      expect((await store.listByOwner("owner-bob")).map((item) => item.id)).toEqual(["c7"]);
    });

    test("what was read is a copy: changing it does not change what is stored", async () => {
      const store = await makeStore();
      await store.put(sample("c8", 1), null);
      const read = await store.get("c8");
      if (!read) throw new Error("missing");
      (read.listening.kinds as string[]).push("im");
      expect((await store.get("c8"))?.listening.kinds).toEqual(["public_channel"]);
    });
  });
}

const entry = (id: string, instance: string) => ({
  id,
  appId: "A1",
  teamId: "T1",
  channelId: "C1",
  ts: "1700000000.000100",
  eventId: null,
  eventTs: "1700000000.000200",
  change: "created" as const,
  kind: "public_channel" as const,
  connectionIds: ["A1:T1:UALICE"],
  instance,
});

/** A lease that has ended by the time anybody asks, and one that holds for far longer than a test lasts. */
const ENDED = 0;
const HOLDS = 3_600_000;

/**
 * What every `DeliveryJournal` must keep for two processes to share it: one owner per live lease, an expired entry taken by one process only.
 * The lease is measured by the journal's own clock (`record` and `renew` say how long it lasts), so the suite needs no clock: it
 * uses leases that have ended already and leases that hold for an hour.
 *
 * A clean stop gives back what it did not finish, and a settled entry is gone. Run it against your own journal, with a database that
 * two connections share.
 *
 * `makeJournal` is called once per test and must return an EMPTY journal. No clock is injected: the suite relies on the journal's
 * own clock only, so a lease of 0 must already have ended when it is asked about next (it ends at or before `now`, never after: a
 * clock frozen inside a transaction, or a test clock that never moves, fails it), and a lease of an hour must hold. Recording an id
 * again while its lease holds changes nothing; once it ended, the new record takes the entry.
 */
export function runDeliveryJournalConformance(
  name: string,
  makeJournal: () =>
    | Promise<import("./types.ts").DeliveryJournal>
    | import("./types.ts").DeliveryJournal,
): void {
  describe(`delivery journal conformance: ${name}`, () => {
    test("an entry whose lease holds is nobody else's, and one whose lease ended is taken with a new lease", async () => {
      const journal = await makeJournal();
      await journal.record(entry("e1", "old"), ENDED);
      await journal.record(entry("held", "old"), HOLDS);
      const taken = await journal.claimExpired("new", HOLDS, 10);
      expect(taken.map((item) => item.id)).toEqual(["e1"]);
      expect(taken[0]).toMatchObject({ instance: "new", channelId: "C1" });
      // Now it is the new one's: not taken again while its lease holds.
      expect(await journal.claimExpired("third", HOLDS, 10)).toEqual([]);
    });

    test("two processes asking at once never get the same entry", async () => {
      const journal = await makeJournal();
      for (let index = 0; index < 6; index++)
        await journal.record(entry(`e${index}`, "old"), ENDED);
      const [left, right] = await Promise.all([
        journal.claimExpired("p1", HOLDS, 10),
        journal.claimExpired("p2", HOLDS, 10),
      ]);
      const ids = [...left, ...right].map((item) => item.id).sort();
      expect(ids).toEqual(["e0", "e1", "e2", "e3", "e4", "e5"]);
    });

    test("the limit is honored", async () => {
      const journal = await makeJournal();
      for (let index = 0; index < 5; index++)
        await journal.record(entry(`l${index}`, "old"), ENDED);
      expect(await journal.claimExpired("p", HOLDS, 2)).toHaveLength(2);
    });

    test("a renewal extends only what the instance still owns", async () => {
      const journal = await makeJournal();
      await journal.record(entry("r1", "a"), ENDED);
      await journal.record(entry("r2", "a"), ENDED);
      await journal.renew("a", ["r1"], HOLDS);
      // r2 was not renewed and ended; r1 holds.
      expect((await journal.claimExpired("b", ENDED, 10)).map((item) => item.id)).toEqual(["r2"]);
      // `a` lost r2: renewing it does nothing for `a`, and does not take it back.
      await journal.renew("a", ["r2"], HOLDS);
      expect((await journal.claimExpired("c", HOLDS, 10)).map((item) => item.id)).toEqual(["r2"]);
    });

    test("a release ends the leases of what the instance owns, and only of that", async () => {
      const journal = await makeJournal();
      await journal.record(entry("s1", "a"), HOLDS);
      await journal.record(entry("s2", "b"), HOLDS);
      await journal.release("a");
      expect((await journal.claimExpired("c", HOLDS, 10)).map((item) => item.id)).toEqual(["s1"]);
    });

    test("a settled entry is gone, and settling what is not there is not an error", async () => {
      const journal = await makeJournal();
      await journal.record(entry("d1", "a"), ENDED);
      await journal.settle("d1");
      await journal.settle("never-there");
      expect(await journal.claimExpired("b", HOLDS, 10)).toEqual([]);
    });

    test("the last frame of an app is remembered per app", async () => {
      const journal = await makeJournal();
      expect(await journal.lastFrame("A1")).toBeNull();
      await journal.saveLastFrame("A1", 123);
      await journal.saveLastFrame("A2", 456);
      expect(await journal.lastFrame("A1")).toBe(123);
      expect(await journal.lastFrame("A2")).toBe(456);
    });

    test("recording an id again while its lease holds changes neither its owner nor its lease", async () => {
      const journal = await makeJournal();
      await journal.record(entry("x1", "a"), HOLDS);
      // The repeat is from another process and asks for a lease that has already ended: it takes nothing and shortens nothing.
      await journal.record(entry("x1", "b"), ENDED);
      expect(await journal.claimExpired("c", HOLDS, 10)).toEqual([]);
      await journal.renew("a", ["x1"], HOLDS);
      await journal.release("b");
      expect(await journal.claimExpired("c", HOLDS, 10)).toEqual([]);
      await journal.release("a");
      expect((await journal.claimExpired("c", HOLDS, 10)).map((item) => item.instance)).toEqual([
        "c",
      ]);
    });

    test("recording an id whose lease ended gives the entry to the recorder, once", async () => {
      const journal = await makeJournal();
      await journal.record(entry("x2", "a"), ENDED);
      await journal.record(entry("x2", "b"), HOLDS);
      expect(await journal.claimExpired("c", HOLDS, 10)).toEqual([]);
      await journal.release("b");
      const taken = await journal.claimExpired("c", HOLDS, 10);
      expect(taken.map((item) => item.id)).toEqual(["x2"]);
    });

    test("what was read is a copy", async () => {
      const journal = await makeJournal();
      await journal.record(entry("k1", "a"), ENDED);
      const [taken] = await journal.claimExpired("b", ENDED, 1);
      if (!taken) throw new Error("missing");
      taken.connectionIds.push("A1:T1:UBOB");
      const [again] = await journal.claimExpired("c", HOLDS, 1);
      expect(again?.connectionIds).toEqual(["A1:T1:UALICE"]);
    });
  });
}

/**
 * What every `DedupeStore` must keep for a message that Slack sends twice to be handled once, in this process or in two: a key is
 * claimed by exactly one caller until it is released.
 *
 * `makeDedupe` is called once per test and must return an EMPTY store. No clock is needed (a key that expires after a while is the
 * store's own business: the suite never waits for it). It needs a store on which two claims can run at the same time.
 */
export function runDedupeStoreConformance(
  name: string,
  makeDedupe: () =>
    | Promise<import("./listener.ts").DedupeStore>
    | import("./listener.ts").DedupeStore,
): void {
  describe(`dedupe store conformance: ${name}`, () => {
    test("a free key is taken once, and a second claim finds it taken", async () => {
      const dedupe = await makeDedupe();
      expect(await dedupe.claim("k1")).toBe(true);
      expect(await dedupe.claim("k1")).toBe(false);
      expect(await dedupe.claim("k2")).toBe(true);
    });

    test("of many claims of one key at the same time exactly one wins", async () => {
      const dedupe = await makeDedupe();
      const results = await Promise.all(Array.from({ length: 12 }, () => dedupe.claim("same")));
      expect(results.filter(Boolean)).toHaveLength(1);
    });

    test("a released key can be claimed again, and releasing a key nobody holds is not an error", async () => {
      const dedupe = await makeDedupe();
      await dedupe.claim("r1");
      await dedupe.release("r1");
      expect(await dedupe.claim("r1")).toBe(true);
      await dedupe.release("never-claimed");
      expect(await dedupe.claim("never-claimed")).toBe(true);
    });
  });
}

/**
 * What every `OAuthStateStore` must keep for a connection to be made only by the person who started it, once: a state is handed
 * out ONCE, atomically, and comes back exactly as it was put. That it has expired or belongs to another person is judged by
 * `oauth.complete` from what `take` returns (the store has no clock and no person to compare), so a store that loses or changes
 * `expiresAt`, `ownerId` or `appId` defeats those checks without a sound.
 *
 * `makeStore` is called once per test and must return an EMPTY store. It needs a store on which two takes can run at the same time.
 */
export function runOAuthStateStoreConformance(
  name: string,
  makeStore: () =>
    | Promise<import("./types.ts").OAuthStateStore>
    | import("./types.ts").OAuthStateStore,
): void {
  const value = { appId: "A1", ownerId: "owner-alice", expiresAt: 1_700_000_600_000 };
  describe(`oauth state store conformance: ${name}`, () => {
    test("a state is taken once, with what was put in it unchanged", async () => {
      const states = await makeStore();
      await states.put("s1", value);
      expect(await states.take("s1")).toEqual(value);
      expect(await states.take("s1")).toBeNull();
    });

    test("of two takes at the same time exactly one gets the state", async () => {
      const states = await makeStore();
      await states.put("s2", value);
      const taken = await Promise.all(Array.from({ length: 8 }, () => states.take("s2")));
      expect(taken.filter((item) => item !== null)).toHaveLength(1);
    });

    test("a state nobody put is not there, and each state is its own", async () => {
      const states = await makeStore();
      expect(await states.take("unknown")).toBeNull();
      await states.put("s3", value);
      await states.put("s4", { ...value, ownerId: "owner-bob", expiresAt: 5 });
      expect(await states.take("s4")).toEqual({ ...value, ownerId: "owner-bob", expiresAt: 5 });
      expect(await states.take("s3")).toEqual(value);
    });

    test("what was put is a copy: changing it afterwards changes nothing stored", async () => {
      const states = await makeStore();
      const mine = { ...value };
      await states.put("s5", mine);
      mine.ownerId = "owner-mallory";
      expect(await states.take("s5")).toEqual(value);
    });
  });
}
