// Tokens Slack rotated are never lost to a store that blinks: they are used from memory and saved again until the store takes them.
import { describe, expect, test } from "bun:test";
import { createMemoryConnectionStore } from "./memory.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";

const tick = (ms = 0) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const everything = { kinds: ["public_channel", "private_channel", "im", "mpim"] } as const;

async function until(condition: () => boolean | Promise<boolean>, ms = 6000) {
  const end = Date.now() + ms;
  while (!(await condition()) && Date.now() < end) await tick(10);
}

describe("a store that is down while rotated tokens are saved", () => {
  test("the new tokens are used meanwhile and saved when the store is back", async () => {
    let fake: FakeSlack | undefined;
    const inner = createMemoryConnectionStore();
    let downUntil = 0;
    const store = {
      ...inner,
      saveCredentials: async (...args: Parameters<typeof inner.saveCredentials>) => {
        if (Date.now() < downUntil) throw new Error("store blinking");
        return inner.saveCredentials(...args);
      },
    };
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: { store },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "oa");
    const before = (await inner.loadCredentials(alice.id))?.version ?? 0;
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    downUntil = Date.now() + 1500;
    await session.send({ channel: "CGEN1", text: "while the store is down" });
    // Still working with the tokens it holds, and nothing needs the person to connect again.
    await session.send({ channel: "CGEN1", text: "and again" });
    await until(async () => ((await inner.loadCredentials(alice.id))?.version ?? 0) > before);
    expect((await inner.loadCredentials(alice.id))?.version).toBeGreaterThan(before);
    expect((await world.slack.connections.get(alice.id, "oa")).status).toBe("active");
    await world.stop();
  });

  test("two refreshes while the store is down save the newest tokens, and the connection keeps working", async () => {
    let fake: FakeSlack | undefined;
    const inner = createMemoryConnectionStore();
    let down = false;
    const store = {
      ...inner,
      saveCredentials: async (...args: Parameters<typeof inner.saveCredentials>) => {
        if (down) throw new Error("store down");
        return inner.saveCredentials(...args);
      },
    };
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: { store },
    });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "oa",
      hears: everything,
    });
    const session = await world.slack.session(alice.id, "oa");
    const first = (await inner.loadCredentials(alice.id))?.version ?? 0;
    down = true;
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    await session.send({ channel: "CGEN1", text: "1" });
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    await session.send({ channel: "CGEN1", text: "2" });
    // The save of the first tokens has been tried and refused by now, so they are held against an older version.
    await tick(1500);
    down = false;
    await until(async () => ((await inner.loadCredentials(alice.id))?.version ?? 0) >= first + 2);
    expect((await inner.loadCredentials(alice.id))?.version).toBe(first + 2);
    await session.send({ channel: "CGEN1", text: "3" });
    expect((await world.slack.connections.get(alice.id, "oa")).status).toBe("active");
    await world.stop();
  });

  test("disconnecting revokes the tokens that were rotated and not saved too", async () => {
    let fake: FakeSlack | undefined;
    const inner = createMemoryConnectionStore();
    let down = false;
    /** Every refresh token the kit tried to save while the store refused it. */
    const rotatedRefreshTokens: string[] = [];
    const store = {
      ...inner,
      saveCredentials: async (...args: Parameters<typeof inner.saveCredentials>) => {
        if (down) {
          rotatedRefreshTokens.push(args[1].userRefreshToken!);
          throw new Error("store down");
        }
        return inner.saveCredentials(...args);
      },
    };
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: { store },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const session = await world.slack.session(alice.id, "oa");
    down = true;
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    await session.send({ channel: "CGEN1", text: "refreshed while the store is down" });
    const live = (fake as FakeSlack).tokenOf("A1", "UALICE");
    const works = async () =>
      (
        (await (
          await (fake as FakeSlack).fetch("https://slack.com/api/auth.test", {
            method: "POST",
            headers: {
              authorization: `Bearer ${live}`,
              "content-type": "application/x-www-form-urlencoded",
            },
            body: "",
          })
        ).json()) as { ok: boolean }
      ).ok;
    expect(await works()).toBe(true);
    const stored = (await inner.loadCredentials(alice.id))!;
    await world.slack.oauth.disconnect(alice.id, "oa");
    expect(await works()).toBe(false);
    // Neither the stored refresh token nor the one only held in memory renews anything.
    for (const refreshToken of new Set([stored.userRefreshToken!, ...rotatedRefreshTokens])) {
      const renewed = (await (
        await (fake as FakeSlack).fetch("https://slack.com/api/oauth.v2.access", {
          method: "POST",
          headers: { authorization: `Basic ${Buffer.from("cid1:secret1").toString("base64")}` },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: refreshToken,
          }).toString(),
        })
      ).json()) as { ok: boolean; error?: string };
      expect(renewed).toMatchObject({ ok: false, error: "invalid_refresh_token" });
    }
    await world.stop();
  });

  test("a refresh that cannot reach Slack says the message was not sent", async () => {
    let fake: FakeSlack | undefined;
    const inner = createMemoryConnectionStore();
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: { store: inner },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const session = await world.slack.session(alice.id, "oa");
    // The record says the token has 100 hours left; Slack's clock says it ended: the first call is refused with token_expired.
    const stored = (await inner.loadCredentials(alice.id))!;
    await inner.saveCredentials(
      alice.id,
      {
        ...stored,
        userExpiresAt: (fake as FakeSlack).now() + 100 * 3600 * 1000,
        version: stored.version + 1,
      },
      stored.version,
    );
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    (fake as FakeSlack).failNext({ method: "oauth.v2.access", network: true, times: 3 });
    const failure = await session.send({ channel: "CGEN1", text: "never left" }).catch((e) => e);
    expect(failure.kind).toBe("unavailable");
    await world.stop();
  });

  test("held tokens that were revoked after the rotation do not lift the need to connect again", async () => {
    let fake: FakeSlack | undefined;
    const inner = createMemoryConnectionStore();
    let down = false;
    const store = {
      ...inner,
      saveCredentials: async (...args: Parameters<typeof inner.saveCredentials>) => {
        if (down) throw new Error("store down");
        return inner.saveCredentials(...args);
      },
    };
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: { store },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const session = await world.slack.session(alice.id, "oa");
    const first = (await inner.loadCredentials(alice.id))?.version ?? 0;
    down = true;
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    await session.send({ channel: "CGEN1", text: "rotated while the store is down" });
    (fake as FakeSlack).revokeTokensSilently("A1", "UALICE");
    await session.send({ channel: "CGEN1", text: "refused" }).catch(() => undefined);
    expect((await inner.get(alice.id))?.status).toBe("needs_reauth");
    down = false;
    await until(async () => ((await inner.loadCredentials(alice.id))?.version ?? 0) > first);
    await tick(100);
    expect((await inner.get(alice.id))?.status).toBe("needs_reauth");
    await world.stop();
  });

  test("held tokens of a disconnected connection never replace the authorization made after", async () => {
    let fake: FakeSlack | undefined;
    const inner = createMemoryConnectionStore();
    let down = false;
    const store = {
      ...inner,
      saveCredentials: async (...args: Parameters<typeof inner.saveCredentials>) => {
        if (down) throw new Error("store down");
        return inner.saveCredentials(...args);
      },
    };
    const world = await createTestWorld({
      rotation: true,
      onFake: (created) => void (fake = created),
      slackOptions: { store },
    });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const session = await world.slack.session(alice.id, "oa");
    down = true;
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    await session.send({ channel: "CGEN1", text: "1" });
    (fake as FakeSlack).advance(13 * 3600 * 1000);
    await session.send({ channel: "CGEN1", text: "2" });
    down = false;
    await world.slack.oauth.disconnect(alice.id, "oa");
    const again = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
    const second = await world.slack.session(again.id, "oa");
    await second.send({ channel: "CGEN1", text: "after connecting again" });
    expect((await inner.get(again.id))?.status).toBe("active");
    await world.stop();
  });
});
