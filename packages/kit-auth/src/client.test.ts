import { describe, expect, test } from "bun:test";
import { createAuthClient, type FetchLike } from "./auth-client.ts";
import { createFakeAuthClient } from "./fake-client.ts";

const session = { account: { id: "1", email: "owner@example.test" }, expiresAt: "2999-01-01" };
const signedIn = { status: "signed-in", session } as const;

describe("auth client", () => {
  test("it does not claim to be signed out when the server was not reached", async () => {
    let answer: FetchLike = async () => {
      throw new TypeError("fetch failed");
    };
    const client = createAuthClient({
      initialState: signedIn,
      fetch: (input, init) => answer(input, init),
    });
    expect(await client.signOut()).toMatchObject({ ok: false, error: { code: "network" } });
    expect(client.getSnapshot().state.status).toBe("signed-in");
    // A page that is not ours (a proxy error, a static fallback) is no proof either.
    answer = async () => new Response("<html></html>");
    expect((await client.signOut()).ok).toBe(false);
    expect(client.getSnapshot().state.status).toBe("signed-in");
    answer = async () => Response.json({ ok: true });
    await client.signOut();
    expect(client.getSnapshot().state.status).toBe("signed-out");
  });

  test("an older answer about who is signed in cannot undo a newer sign-in", async () => {
    let releaseLoad = (): void => {};
    const client = createAuthClient({
      fetch: async (path) => {
        if (!path.endsWith("/session")) return Response.json(session);
        await new Promise<void>((resolve) => (releaseLoad = resolve));
        return Response.json({ error: { code: "unauthenticated", message: "" } }, { status: 401 });
      },
    });
    const loading = client.load();
    await client.signInWithPassword({ email: "owner@example.test", password: "whatever long" });
    releaseLoad();
    await loading;
    expect(client.getSnapshot()).toMatchObject({ state: { status: "signed-in" }, pending: null });
  });

  // Screens tested against the fake must meet the same refusal the server gives.
  test("a fake account with no password asks for a code before the first one, as the server does", async () => {
    const client = createFakeAuthClient({ signedInAs: "owner@example.test", hasPassword: false });
    const first = { newPassword: "a long first password" };
    expect(await client.setPassword(first)).toMatchObject({ error: { code: "code_required" } });
    await client.requestPasswordReset("owner@example.test");
    await client.resetPassword({ email: "owner@example.test", code: "12345678", ...first });
    const change = { newPassword: "a long changed password" };
    expect(await client.setPassword(change)).toMatchObject({
      error: { code: "invalid_credentials" },
    });
    expect((await client.setPassword({ currentPassword: first.newPassword, ...change })).ok).toBe(
      true,
    );
  });

  test("a session the server no longer accepts signs the client out", async () => {
    const client = createAuthClient({
      initialState: signedIn,
      fetch: async () =>
        Response.json({ error: { code: "unauthenticated", message: "" } }, { status: 401 }),
    });
    await client.setPassword({ newPassword: "another long password" });
    expect(client.getSnapshot().state.status).toBe("signed-out");
  });
});
