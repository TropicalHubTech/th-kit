// Tokens Slack rotated are the live ones: they are saved as the newest of what the store has, never over another authorization of
// the same person, never after a revocation, and a `needs_reauth` that they did not cause is not lifted by them.
import { describe, expect, test } from "bun:test";
import { isSlackError } from "./errors.ts";
import { createMemoryConnectionStore } from "./memory.ts";
import { patchConnection } from "./patch.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";
import type { ConnectionStore } from "./types.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean | Promise<boolean>, ms = 6000) {
  const end = Date.now() + ms;
  while (!(await condition()) && Date.now() < end) await tick(10);
}

const HOURS_13 = 13 * 3600 * 1000;

async function rotatingWorld(
  wrap: (inner: ConnectionStore) => ConnectionStore,
  extra = {},
  spy?: (url: string, init: RequestInit) => void,
) {
  let fake: FakeSlack | undefined;
  const inner = createMemoryConnectionStore();
  const world = await createTestWorld({
    rotation: true,
    onFake: (created) => void (fake = created),
    slackOptions: {
      store: wrap(inner),
      ...(spy
        ? {
            fetch: async (url: string, init: RequestInit) => {
              spy(url, init);
              return (fake as FakeSlack).fetch(url, init);
            },
          }
        : {}),
      ...extra,
    },
  });
  const alice = await world.connect({
    appId: "A1",
    userId: "UALICE",
    ownerId: "oa",
    hears: everything,
  });
  const session = await world.slack.session(alice.id, "oa");
  return { world, inner, alice, session, fake: fake as FakeSlack };
}

describe("a refresh and the connection's mark", () => {
  test("a refresh that worked writes no status: a normal refresh leaves the connection as it was", async () => {
    let puts = 0;
    const { world, session, fake } = await rotatingWorld((inner) => ({
      ...inner,
      put: (connection, expected) => {
        puts += 1;
        return inner.put(connection, expected);
      },
    }));
    puts = 0;
    fake.advance(HOURS_13);
    await session.send({ channel: "CGEN1", text: "after a refresh" });
    expect(puts).toBe(0);
    await world.stop();
  });

  test("a save that failed after its deadline does not lift a mark: nothing was stored", async () => {
    let slow = false;
    let marked = false;
    const { world, inner, alice, session, fake } = await rotatingWorld(
      (store) => ({
        ...store,
        saveCredentials: async (...args: Parameters<typeof store.saveCredentials>) => {
          if (!slow) return store.saveCredentials(...args);
          // The mark is made while the first save is on its way; every save then fails after its deadline.
          if (!marked) {
            marked = true;
            await patchConnection(store, alice.id, (current) => ({
              ...current,
              status: "needs_reauth",
            }));
          }
          await tick(120);
          throw new Error("store failed late");
        },
      }),
      { projectTimeoutMs: 40 },
    );
    const before = (await inner.loadCredentials(alice.id))!.version;
    slow = true;
    fake.advance(HOURS_13);
    await session.send({ channel: "CGEN1", text: "held while the save fails" });
    await tick(300);
    expect((await inner.get(alice.id))?.status).toBe("needs_reauth");
    slow = false;
    await until(async () => ((await inner.loadCredentials(alice.id))?.version ?? 0) > before);
    await world.stop();
  });

  test("tokens that another process stored while the connection was being marked lift that mark", async () => {
    let armed = false;
    const { world, inner, alice, session, fake } = await rotatingWorld(
      (store) => ({
        ...store,
        put: async (connection, expected) => {
          const stored = await store.put(connection, expected);
          if (armed && connection.status === "needs_reauth") {
            armed = false;
            // The winner of the refresh writes its tokens just after the mark.
            const current = (await store.loadCredentials(alice.id))!;
            await store.saveCredentials(
              alice.id,
              { ...current, version: current.version + 1 },
              current.version,
            );
          }
          return stored;
        },
      }),
      { refreshWaitMs: 20 },
    );
    armed = true;
    fake.advance(HOURS_13);
    fake.failNext({ method: "oauth.v2.access", error: "invalid_refresh_token" });
    await session.send({ channel: "CGEN1", text: "refresh refused, the winner lands late" });
    expect((await inner.get(alice.id))?.status).toBe("active");
    await world.stop();
  });

  test("a store that cannot write the mark does not hide that the refresh was refused", async () => {
    let refusing = false;
    const { world, session, fake } = await rotatingWorld(
      (store) => ({
        ...store,
        put: async (connection, expected) => {
          if (refusing && connection.status === "needs_reauth") throw new Error("store down");
          return store.put(connection, expected);
        },
      }),
      { refreshWaitMs: 5 },
    );
    refusing = true;
    fake.advance(HOURS_13);
    fake.failNext({ method: "oauth.v2.access", error: "invalid_refresh_token" });
    const error = await session
      .send({ channel: "CGEN1", text: "refused" })
      .catch((caught: unknown) => caught);
    expect(isSlackError(error, "auth")).toBe(true);
    await world.stop();
  });
});

describe("rotated tokens that the store has not taken", () => {
  test("a store that failed once is tried again before the call goes on", async () => {
    let failures = 0;
    const { world, inner, alice, session, fake } = await rotatingWorld((store) => ({
      ...store,
      saveCredentials: async (...args: Parameters<typeof store.saveCredentials>) => {
        if (failures > 0) {
          failures -= 1;
          throw new Error("store blinked");
        }
        return store.saveCredentials(...args);
      },
    }));
    const before = (await inner.loadCredentials(alice.id))!.version;
    failures = 1;
    fake.advance(HOURS_13);
    await session.send({ channel: "CGEN1", text: "saved on the second try" });
    expect((await inner.loadCredentials(alice.id))!.version).toBe(before + 1);
    await world.stop();
  });

  /** Two rotations that the store did not take, then a store that is back. */
  async function heldTwice() {
    let down = false;
    const bearers: string[] = [];
    const rig = await rotatingWorld(
      (store) => ({
        ...store,
        saveCredentials: async (...args: Parameters<typeof store.saveCredentials>) => {
          if (down) throw new Error("store down");
          return store.saveCredentials(...args);
        },
      }),
      {},
      (url, init) => {
        if (url.includes("chat.postMessage"))
          bearers.push(String((init.headers as Record<string, string>).authorization));
      },
    );
    down = true;
    rig.fake.advance(HOURS_13);
    await rig.session.send({ channel: "CGEN1", text: "rotated while the store is down" });
    rig.fake.advance(HOURS_13);
    await rig.session.send({ channel: "CGEN1", text: "and rotated again" });
    return { ...rig, bearers, up: () => void (down = false) };
  }
  const revokes = (fake: FakeSlack) =>
    fake.calls().filter((call) => call.method === "auth.revoke").length;

  test("another authorization of the same person that appears in the store is never overwritten", async () => {
    const { world, inner, alice, up } = await heldTwice();
    // The person connected again through another process: the row is theirs from now on, not the one the held tokens came from.
    await inner.remove(alice.id);
    up();
    const again = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const authorized = (await inner.loadCredentials(again.id))!;
    await tick(900);
    const now = (await inner.loadCredentials(again.id))!;
    expect(now.userToken).toBe(authorized.userToken);
    expect(now.version).toBe(authorized.version);
    await world.stop();
  });

  test("the new authorization is used at once, and disconnecting revokes only its tokens", async () => {
    const { world, inner, alice, bearers, fake, up } = await heldTwice();
    await inner.remove(alice.id);
    up();
    const again = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const authorized = (await inner.loadCredentials(again.id))!;
    const second = await world.slack.session(again.id, "oa");
    await second.send({ channel: "CGEN1", text: "as the new authorization" });
    expect(bearers.at(-1)).toBe(`Bearer ${authorized.userToken}`);
    const before = revokes(fake);
    await world.slack.oauth.disconnect(again.id, "oa");
    // Its access token and its refresh token.
    expect(revokes(fake) - before).toBe(2);
    await world.stop();
  });

  test("tokens held for a connection that was disconnected are never revoked with the next one", async () => {
    const { world, alice, fake, up } = await heldTwice();
    up();
    const first = revokes(fake);
    await world.slack.oauth.disconnect(alice.id, "oa");
    // Held and stored tokens of the first authorization, an access and a refresh token each.
    expect(revokes(fake) - first).toBe(4);
    const again = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const before = revokes(fake);
    await world.slack.oauth.disconnect(again.id, "oa");
    expect(revokes(fake) - before).toBe(2);
    await world.stop();
  });

  test("a connection that was revoked meanwhile gets no tokens saved", async () => {
    let down = false;
    const { world, inner, alice, session, fake } = await rotatingWorld((store) => ({
      ...store,
      saveCredentials: async (...args: Parameters<typeof store.saveCredentials>) => {
        if (down) throw new Error("store down");
        return store.saveCredentials(...args);
      },
    }));
    const before = (await inner.loadCredentials(alice.id))!;
    down = true;
    fake.advance(HOURS_13);
    await session.send({ channel: "CGEN1", text: "rotated while the store is down" });
    await patchConnection(inner, alice.id, (current) => ({ ...current, status: "revoked" }));
    down = false;
    await tick(900);
    const now = (await inner.loadCredentials(alice.id))!;
    expect(now.userToken).toBe(before.userToken);
    expect(now.version).toBe(before.version);
    await world.stop();
  });
});
