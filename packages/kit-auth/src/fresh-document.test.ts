import { describe, expect, test } from "bun:test";
import { createAuthClient } from "./auth-client.ts";
import { createFakeAuthClient } from "./fake-client.ts";
import { openFreshOnPersonChange } from "./fresh-document.ts";

const PLACES = { signedIn: "/home", signedOut: "/login", sessionEnded: "/ended" };
const EMAIL = "owner@example.test";

function follow(client: Parameters<typeof openFreshOnPersonChange>[0]) {
  const opened: string[] = [];
  openFreshOnPersonChange(client, { ...PLACES, open: (path) => opened.push(path) });
  return opened;
}

describe("a new document whenever the person changes", () => {
  test("whatever the way in, and not while the code is waited for", async () => {
    for (const signIn of [
      (client: ReturnType<typeof createFakeAuthClient>) =>
        client.verifyCode({ email: EMAIL, code: "12345678" }),
      (client: ReturnType<typeof createFakeAuthClient>) =>
        client.signInWithPassword({ email: EMAIL, password: "a long password" }),
    ]) {
      // With and without having asked who is signed in before.
      for (const isAsked of [true, false]) {
        const client = createFakeAuthClient();
        const opened = follow(client);
        if (isAsked) await client.load();
        await client.requestCode(EMAIL);
        expect(opened).toEqual([]);
        await signIn(client);
        expect(opened).toEqual(["/home"]);
      }
    }
  });

  test("signing out, here or everywhere, goes to the sign-in; a session that ended goes to its own page", async () => {
    for (const leave of ["signOut", "signOutEverywhere"] as const) {
      const client = createFakeAuthClient({ signedInAs: EMAIL });
      const opened = follow(client);
      await client[leave]();
      expect(opened).toEqual(["/login"]);
    }
    const client = createFakeAuthClient({ signedInAs: EMAIL });
    const opened = follow(client);
    client.failNext("unauthenticated");
    await client.load();
    expect(opened).toEqual(["/ended"]);
  });

  test("signing out while an older question is still unanswered goes to the sign-in", async () => {
    const answers: ((response: Response) => void)[] = [];
    const client = createAuthClient({
      initialState: {
        status: "signed-in",
        session: { account: { id: "first", email: EMAIL }, expiresAt: "2999-01-01T00:00:00.000Z" },
      },
      fetch: (path) =>
        path.endsWith("/sign-out")
          ? Promise.resolve(Response.json({ ok: true }))
          : new Promise((resolve) => answers.push(resolve)),
    });
    const opened = follow(client);
    const signedOut = client.signOut();
    const asked = client.load();
    await signedOut;
    for (const answer of answers) answer(Response.json({}, { status: 500 }));
    await asked;
    expect(opened).toEqual(["/login"]);
  });

  test("the same person stays on the page: opening it, changing the password, a server that does not answer", async () => {
    const client = createFakeAuthClient({
      signedInAs: EMAIL,
      initialState: { status: "unknown" },
    });
    const opened = follow(client);
    await client.load();
    await client.setPassword({ currentPassword: "old password", newPassword: "a new password" });
    client.failNext("unavailable");
    await client.load();
    expect(opened).toEqual([]);
  });

  test("another tab signed in as somebody else: the next answer opens a new document", async () => {
    let id = "first";
    const client = createAuthClient({
      fetch: async () =>
        Response.json({ account: { id, email: EMAIL }, expiresAt: "2999-01-01T00:00:00.000Z" }),
    });
    const opened = follow(client);
    await client.load();
    id = "second";
    await client.load();
    expect(opened).toEqual(["/home"]);
  });
});
