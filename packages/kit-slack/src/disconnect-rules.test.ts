// A disconnect leaves nothing of the person alive at Slack, whatever a token refresh is doing meanwhile, in this process or in
// another one that shares the store.
import { describe, expect, test } from "bun:test";
import { createSlack } from "./client.ts";
import { createMemoryConnectionStore, createMemoryStateStore } from "./memory.ts";
import { createTestWorld, type FakeSlack } from "./testing.ts";

const HOURS_13 = 13 * 3600 * 1000;

const gate = () => {
  let open = () => {};
  const passed = new Promise<void>((done) => (open = done));
  return { open, passed };
};

async function until(condition: () => boolean | Promise<boolean>) {
  for (let step = 0; step < 400 && !(await condition()); step++)
    await new Promise((done) => setTimeout(done, 10));
}

interface Issued {
  access_token?: string;
  refresh_token?: string;
}

/**
 * Two clients over one store and one Slack. `hold.refresh` keeps the answer of a refresh Slack already made; `hold.revoke` keeps a
 * revocation from leaving. A store that is `down` saves no tokens.
 */
async function twoClients() {
  let fake: FakeSlack | undefined;
  const inner = createMemoryConnectionStore();
  const store = {
    ...inner,
    down: false,
    async saveCredentials(...args: Parameters<typeof inner.saveCredentials>) {
      if (store.down) throw new Error("store down");
      return inner.saveCredentials(...args);
    },
  };
  const hold: { refresh?: Promise<void> | undefined; revoke?: Promise<void> | undefined } = {};
  const seen = { refreshes: 0, revokes: 0 };
  /** Every access and refresh token Slack issued. */
  const issued = { access: new Set<string>(), refresh: new Set<string>() };
  const fetch = async (url: string, init: RequestInit) => {
    if (url.includes("auth.revoke")) {
      seen.revokes++;
      await hold.revoke;
    }
    const response = await fake!.fetch(url, init);
    if (url.includes("oauth.v2.access")) {
      const body = (await response.clone().json()) as Issued & { authed_user?: Issued };
      const pair = body.authed_user ?? body;
      if (pair.access_token) issued.access.add(pair.access_token);
      if (pair.refresh_token) issued.refresh.add(pair.refresh_token);
      if (String(init.body).includes("refresh_token")) {
        seen.refreshes++;
        await hold.refresh;
      }
    }
    return response;
  };
  const world = await createTestWorld({
    rotation: true,
    onFake: (made) => void (fake = made),
    slackOptions: { store, fetch },
  });
  const other = createSlack({
    apps: [
      { appId: "A1", teamId: "T1", clientId: "cid1", clientSecret: "secret1", appToken: "xapp-1" },
    ],
    store,
    states: createMemoryStateStore(),
    fetch,
    now: fake!.now,
  });
  const alice = await world.connect({ appId: "A1", userId: "UALICE", ownerId: "oa" });
  const session = await world.slack.session(alice.id, "oa");
  const send = () => session.send({ channel: "CGEN1", text: "hi" }).catch((error) => error);
  const post = async (method: string, authorization: string, body = "") => {
    const headers = { authorization, "content-type": "application/x-www-form-urlencoded" };
    const url = `https://slack.com/api/${method}`;
    const answer = await fake!.fetch(url, { method: "POST", headers, body });
    return ((await answer.json()) as { ok: boolean }).ok;
  };
  /** How many of the tokens Slack issued still work: an access token that is accepted, a refresh token that renews. */
  const alive = async () => {
    const app = `Basic ${Buffer.from("cid1:secret1").toString("base64")}`;
    let working = 0;
    for (const token of issued.access) if (await post("auth.test", `Bearer ${token}`)) working++;
    for (const token of issued.refresh) {
      const renewal = new URLSearchParams({ grant_type: "refresh_token", refresh_token: token });
      if (await post("oauth.v2.access", app, renewal.toString())) working++;
    }
    return working;
  };
  fake!.advance(HOURS_13);
  return { world, other, fake: fake!, store, hold, seen, alice, send, alive };
}

describe("a disconnect while a token is being refreshed", () => {
  test("waits for the refresh of this process and revokes what it brought", async () => {
    const { world, hold, seen, alice, send, alive } = await twoClients();
    const answer = gate();
    hold.refresh = answer.passed;
    const sending = send();
    await until(() => seen.refreshes === 1);
    // What works at the moment the disconnect says it is done.
    const left = world.slack.oauth.disconnect(alice.id, "oa").then(alive);
    // Time for a disconnect that did not wait to be done before the refresh is.
    await new Promise((done) => setTimeout(done, 50));
    answer.open();
    expect(await left).toBe(0);
    await sending;
    await world.stop();
  });

  test("starts no refresh once it began", async () => {
    const { world, hold, seen, alice, send, alive } = await twoClients();
    const revocation = gate();
    hold.revoke = revocation.passed;
    const leaving = world.slack.oauth.disconnect(alice.id, "oa");
    await until(() => seen.revokes === 1);
    expect(await send()).toMatchObject({ kind: "not_found" });
    expect(seen.refreshes).toBe(0);
    revocation.open();
    await leaving;
    expect(await alive()).toBe(0);
    await world.stop();
  });

  test("a refresh of another process that finds the connection gone revokes what it got", async () => {
    const { world, other, hold, seen, alice, send, alive } = await twoClients();
    const answer = gate();
    hold.refresh = answer.passed;
    const sending = send();
    await until(() => seen.refreshes === 1);
    await other.oauth.disconnect(alice.id, "oa");
    answer.open();
    expect(await sending).toMatchObject({ kind: "not_found" });
    expect(await alive()).toBe(0);
    await world.stop();
  });

  test("tokens another process saved while this one was revoking are revoked too", async () => {
    const { world, other, hold, seen, alice, send, alive } = await twoClients();
    const revocation = gate();
    hold.revoke = revocation.passed;
    const leaving = other.oauth.disconnect(alice.id, "oa");
    await until(() => seen.revokes === 1);
    await send();
    revocation.open();
    await leaving;
    expect(await alive()).toBe(0);
    await world.stop();
  });

  test("tokens another process held unsaved are revoked once it sees the connection is gone", async () => {
    const { world, other, store, seen, alice, send, alive } = await twoClients();
    store.down = true;
    await send();
    await other.oauth.disconnect(alice.id, "oa");
    store.down = false;
    // Saved again with growing waits: the next try finds no connection.
    await until(() => seen.revokes >= 4);
    expect(await alive()).toBe(0);
    await world.stop();
  });
});
