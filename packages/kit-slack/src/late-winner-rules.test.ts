// Two processes refresh one token (Slack rotation: the refresh token is single use). The loser marks the connection `needs_reauth`
// when the winner is late; tokens that are valid and stored afterwards lift that mark, and only that one.
import { describe, expect, test } from "bun:test";
import { createCredentialManager } from "./credentials.ts";
import { STORE_METHODS, bounded } from "./deadline.ts";
import { SlackError } from "./errors.ts";
import { createMemoryConnectionStore } from "./memory.ts";
import { markNeedsReauth, patchConnection } from "./patch.ts";
import type { Transport } from "./transport.ts";
import type { ConnectionStatus, SlackAppConfig, SlackConnection } from "./types.ts";

const id = "A1:T1:U1";
const app: SlackAppConfig = {
  appId: "A1",
  teamId: "T1",
  clientId: "client",
  clientSecret: "secret",
  appToken: "xapp-1",
};

async function rig(options: { deadlineMs?: number } = {}) {
  const store = createMemoryConnectionStore();
  const connection: SlackConnection = {
    id,
    appId: "A1",
    teamId: "T1",
    slackUserId: "U1",
    ownerId: "owner",
    status: "active",
    scopes: [],
    listening: { kinds: ["public_channel"] },
    createdAt: 0,
    version: 1,
  };
  await store.put(connection, null);
  await store.saveCredentials(
    id,
    { userToken: "old", userRefreshToken: "r1", userExpiresAt: 1_000, version: 1 },
    null,
  );
  let spent = false;
  const transport = {
    now: () => 5_000_000,
    sleep: async () => undefined,
    // Slack honours the single-use refresh token once.
    call: async () => {
      if (spent)
        throw new SlackError({ kind: "auth", operation: "oauth.v2.access", hint: "refused" });
      spent = true;
      return {
        ok: true,
        authed_user: { access_token: "new", refresh_token: "r2", expires_in: 43_200 },
      };
    },
  } as unknown as Transport;
  // The winner's save is held until the test lets it land: after the loser gave up.
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let saving: () => void = () => undefined;
  const winnerSaving = new Promise<void>((resolve) => (saving = resolve));
  const slowStore: typeof store = {
    ...store,
    saveCredentials: async (...args) => {
      saving();
      await gate;
      return store.saveCredentials(...args);
    },
  };
  const apps = new Map([["A1", app]]);
  const needsReauth = (connectionId: string) => markNeedsReauth(store, connectionId);
  const winner = createCredentialManager({
    store: options.deadlineMs
      ? bounded(slowStore, STORE_METHODS, options.deadlineMs, "store")
      : slowStore,
    apps,
    transport,
    needsReauth,
    winnerWaitMs: 20,
  });
  const loser = createCredentialManager({
    store,
    apps,
    transport,
    needsReauth,
    winnerWaitMs: 20,
  });
  return { store, winner, loser, release, winnerSaving };
}

describe("a winner whose tokens land after the loser gave up", () => {
  test("lifts the needs_reauth the loser marked, because the tokens it stored are valid", async () => {
    const { store, winner, loser, release, winnerSaving } = await rig();
    const winning = winner.userToken(id);
    await winnerSaving;
    await expect(loser.userToken(id)).rejects.toThrow();
    expect((await store.get(id))?.status).toBe("needs_reauth");
    release();
    expect(await winning).toBe("new");
    expect((await store.get(id))?.status).toBe("active");
    expect((await store.loadCredentials(id))?.userToken).toBe("new");
    expect(await loser.userToken(id)).toBe("new");
  });

  for (const status of ["revoked", "paused"] as const satisfies readonly ConnectionStatus[])
    test(`never brings a ${status} connection back, and still keeps the rotated tokens`, async () => {
      const { store, winner, loser, release, winnerSaving } = await rig();
      const winning = winner.userToken(id);
      await winnerSaving;
      await patchConnection(store, id, (current) => ({ ...current, status }));
      await expect(loser.userToken(id)).rejects.toThrow();
      release();
      await winning;
      expect((await store.get(id))?.status).toBe(status);
      expect((await store.loadCredentials(id))?.userToken).toBe("new");
    });

  test("also when its write was cut by the deadline and landed afterwards", async () => {
    const { store, winner, loser, release, winnerSaving } = await rig({ deadlineMs: 15 });
    const winning = winner.userToken(id).catch((error: unknown) => error);
    await winnerSaving;
    await expect(loser.userToken(id)).rejects.toThrow();
    // The tokens it rotated are used while the store does not answer, and saved when it does.
    expect(await winning).toBe("new");
    release();
    const end = Date.now() + 2_000;
    while ((await store.get(id))?.status !== "active" && Date.now() < end)
      await new Promise((resolve) => setTimeout(resolve, 2));
    expect((await store.get(id))?.status).toBe("active");
    expect((await store.loadCredentials(id))?.userToken).toBe("new");
  });

  test("never brings back a connection the owner removed", async () => {
    const { store, winner, loser, release, winnerSaving } = await rig();
    const winning = winner.userToken(id);
    await winnerSaving;
    await expect(loser.userToken(id)).rejects.toThrow();
    await store.remove(id);
    release();
    await winning.catch(() => undefined);
    expect(await store.get(id)).toBeNull();
  });
});
