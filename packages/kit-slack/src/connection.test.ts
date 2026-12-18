// Connecting a person and keeping the connection alive: the OAuth flow, rotating tokens, dead tokens.
import { describe, expect, test } from "bun:test";
import { patchConnection } from "./patch.ts";
import { createSlack } from "./client.ts";
import { SlackDeclarationError } from "./errors.ts";
import { createMemoryConnectionStore, createMemoryStateStore } from "./memory.ts";
import { explainOAuthError, STATE_TTL_MS } from "./oauth.ts";
import { checkScopes } from "./scopes.ts";
import { createTestWorld } from "./testing.ts";

const redirectUri = "https://example.test/callback";
const capabilities = ["public_channels", "people", "send"] as const;

describe("OAuth", () => {
  test("a state works once, for the person who started it, and expires with the code", async () => {
    const world = await createTestWorld();
    const start = () =>
      world.slack.oauth.authorizeUrl({
        appId: "A1",
        ownerId: "owner-alice",
        capabilities,
        redirectUri,
      });
    const approve = (userId = "UALICE") => {
      const approved = world.fake.approve({ appId: "A1", userId, scopes: ["channels:history"] });
      if ("error" in approved) throw new Error(approved.error);
      return approved.code;
    };
    const first = await start();
    await world.slack.oauth.complete({
      appId: "A1",
      code: approve(),
      state: first.state,
      ownerId: "owner-alice",
      redirectUri,
    });
    await expect(
      world.slack.oauth.complete({
        appId: "A1",
        code: approve(),
        state: first.state,
        ownerId: "owner-alice",
        redirectUri,
      }),
    ).rejects.toMatchObject({ kind: "auth" });

    // Started by carol's owner, finished by somebody else, for an account nobody has connected yet.
    const other = await world.slack.oauth.authorizeUrl({
      appId: "A1",
      ownerId: "owner-carol",
      capabilities,
      redirectUri,
    });
    await expect(
      world.slack.oauth.complete({
        appId: "A1",
        code: approve("UCAROL"),
        state: other.state,
        ownerId: "owner-mallory",
        redirectUri,
      }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect(await world.slack.connections.get("A1:T1:UCAROL")).toBeNull();
    // The state is spent even by the wrong person: it cannot be tried again by the right one.
    await expect(
      world.slack.oauth.complete({
        appId: "A1",
        code: approve("UCAROL"),
        state: other.state,
        ownerId: "owner-carol",
        redirectUri,
      }),
    ).rejects.toMatchObject({ kind: "auth" });

    const late = await start();
    world.fake.advance(STATE_TTL_MS + 1);
    await expect(
      world.slack.oauth.complete({
        appId: "A1",
        code: approve(),
        state: late.state,
        ownerId: "owner-alice",
        redirectUri,
      }),
    ).rejects.toMatchObject({ kind: "auth" });
    await world.stop();
  });

  test("the authorization link asks for the user scopes of the capabilities, an https redirect, and the workspace", async () => {
    const world = await createTestWorld();
    const { url } = await world.slack.oauth.authorizeUrl({
      appId: "A1",
      ownerId: "o",
      capabilities,
      redirectUri,
      bot: true,
    });
    const query = new URL(url).searchParams;
    expect(query.get("user_scope")).toBe("channels:history,channels:read,chat:write,users:read");
    expect(query.get("scope")).toBe("chat:write");
    expect(query.get("team")).toBe("T1");
    await expect(
      world.slack.oauth.authorizeUrl({
        appId: "A1",
        ownerId: "o",
        capabilities,
        redirectUri: "http://localhost:3000/callback",
      }),
    ).rejects.toBeInstanceOf(SlackDeclarationError);
    await world.stop();
  });

  test("an exchange for another workspace or an org-wide install is refused, and nothing is stored", async () => {
    const answers: unknown[] = [
      {
        ok: true,
        team: { id: "T9" },
        authed_user: { id: "UALICE", access_token: "xoxp-1", scope: "channels:history" },
      },
      {
        ok: true,
        is_enterprise_install: true,
        team: null,
        enterprise: { id: "E1" },
        authed_user: { id: "UALICE", access_token: "xoxp-1" },
      },
    ];
    const store = createMemoryConnectionStore();
    const slack = createSlack({
      apps: [{ appId: "A1", teamId: "T1", clientId: "c", clientSecret: "s", appToken: "xapp-1" }],
      store,
      states: createMemoryStateStore(),
      fetch: async () => new Response(JSON.stringify(answers.shift()), { status: 200 }),
    });
    for (const expected of ["not_distributed", "unsupported"]) {
      const { state } = await slack.oauth.authorizeUrl({
        appId: "A1",
        ownerId: "owner-alice",
        capabilities,
        redirectUri,
      });
      await expect(
        slack.oauth.complete({
          appId: "A1",
          code: "c",
          state,
          ownerId: "owner-alice",
          redirectUri,
        }),
      ).rejects.toMatchObject({ kind: expected });
    }
    expect(await store.listByOwner("owner-alice")).toEqual([]);
  });

  test("a Slack account already connected by another person cannot be taken", async () => {
    const world = await createTestWorld();
    await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    await expect(
      world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-mallory" }),
    ).rejects.toMatchObject({ kind: "forbidden" });
    expect((await world.slack.connections.get("A1:T1:UALICE"))?.ownerId).toBe("owner-alice");
    await world.stop();
  });

  test("connecting again keeps what the person chose to hear", async () => {
    const world = await createTestWorld();
    await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["im"] },
    });
    const again = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    expect(again.listening.kinds).toEqual(["im"]);
    await world.stop();
  });

  test("an app that is not distributed answers with what to do", () => {
    expect(explainOAuthError("invalid_team_for_non_distributed_app")).toContain("not distributed");
    const world = createTestWorld();
    return world.then((ready) => {
      expect(ready.fake.approve({ appId: "A1", userId: "UNOBODY", scopes: [] })).toEqual({
        error: "invalid_team_for_non_distributed_app",
      });
      return ready.stop();
    });
  });

  test("disconnecting revokes the tokens at Slack and forgets the connection", async () => {
    const world = await createTestWorld();
    const connection = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
    });
    const token = world.fake.tokenOf("A1", "UALICE");
    await world.slack.oauth.disconnect(connection.id, "owner-alice");
    expect(await world.slack.connections.get(connection.id)).toBeNull();
    const probe = await world.fake.fetch("https://slack.com/api/auth.test", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(await probe.json()).toMatchObject({ ok: false, error: "token_revoked" });
    await world.stop();
  });
});

describe("rotating tokens", () => {
  test("a token near its end is refreshed once, however many calls ask at the same time", async () => {
    const world = await createTestWorld({ rotation: true });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.advance(12 * 60 * 60_000 - 60_000);
    const before = world.fake.calls().filter((call) => call.method === "oauth.v2.access").length;
    await Promise.all([1, 2, 3, 4, 5].map(() => session.conversation("CGEN1")));
    const refreshes =
      world.fake.calls().filter((call) => call.method === "oauth.v2.access").length - before;
    expect(refreshes).toBe(1);
    // The new token works and the stored version moved.
    await expect(session.conversation("CGEN1")).resolves.toMatchObject({ id: "CGEN1" });
    await world.stop();
  });

  test("a refresh Slack refuses makes the connection need the person again", async () => {
    const world = await createTestWorld({ rotation: true });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.failNext({ method: "oauth.v2.access", error: "invalid_refresh_token" });
    world.fake.advance(12 * 60 * 60_000);
    await expect(session.conversation("CGEN1")).rejects.toMatchObject({ kind: "auth" });
    expect((await world.slack.connections.get(alice.id))?.status).toBe("needs_reauth");
    await expect(world.slack.session(alice.id, "owner-alice")).rejects.toMatchObject({
      kind: "auth",
    });
    await world.stop();
  });
});

describe("the two tokens of one connection", () => {
  test("both due at once: both are refreshed and neither is thrown away", async () => {
    const world = await createTestWorld({ rotation: true });
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      bot: true,
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.join("CGEN1", "UA1BOT");
    world.fake.advance(12 * 60 * 60_000 - 60_000);
    await Promise.all([
      session.conversation("CGEN1"),
      session.send({ channel: "CGEN1", text: "as the bot", as: "bot" }),
    ]);
    // Both keep working afterwards: the tokens saved are the ones Slack issued last.
    await expect(session.conversation("CGEN1")).resolves.toMatchObject({ id: "CGEN1" });
    await expect(
      session.send({ channel: "CGEN1", text: "as the bot again", as: "bot" }),
    ).resolves.toBeDefined();
    expect((await world.slack.connections.get(alice.id))?.status).toBe("active");
    await world.stop();
  });

  test("a change made from a stale copy never brings back a forgotten connection or undoes a pause", async () => {
    const store = createMemoryConnectionStore();
    const world = await createTestWorld({ slackOptions: { store } });
    const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "owner-alice" });
    await world.slack.connections.pause(alice.id, "owner-alice");
    await patchConnection(store, alice.id, (current) => ({ ...current, botUserId: null }));
    expect((await store.get(alice.id))?.status).toBe("paused");
    await store.remove(alice.id);
    expect(
      await patchConnection(store, alice.id, (current) => ({ ...current, status: "needs_reauth" })),
    ).toBeNull();
    expect(await store.get(alice.id)).toBeNull();
    await world.stop();
  });
});

describe("a token that stops working", () => {
  test("a revoked token marks the connection, and it receives nothing afterwards", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      hears: { kinds: ["public_channel"] },
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    world.fake.revokeTokensSilently("A1", "UALICE");
    await expect(session.conversation("CGEN1")).rejects.toMatchObject({ kind: "auth" });
    expect((await world.slack.connections.get(alice.id))?.status).toBe("needs_reauth");
    world.fake.say({ channel: "CGEN1", user: "UCAROL", text: "after the token died" });
    await world.settle();
    expect(world.delivered).toHaveLength(0);
    await world.stop();
  });

  test("a scope the token lacks says which, in words", async () => {
    const world = await createTestWorld();
    const alice = await world.connect({
      appId: "A1",
      userId: "UALICE",
      ownerId: "owner-alice",
      capabilities: ["public_channels"],
    });
    const session = await world.slack.session(alice.id, "owner-alice");
    await expect(session.send({ channel: "CGEN1", text: "hello" })).rejects.toMatchObject({
      kind: "missing_scope",
      missingScopes: ["chat:write"],
    });
    const check = await world.slack.connections.checkScopes(alice.id, "owner-alice", [
      "public_channels",
      "send",
      "files_write",
    ]);
    expect(check.ok).toBe(false);
    expect(check.text).toContain(
      "send (send, edit and delete messages as the person) needs chat:write",
    );
    expect(check.text).toContain("connect again");
    expect(checkScopes(["chat:write"], ["send"]).ok).toBe(true);
    await world.stop();
  });
});
