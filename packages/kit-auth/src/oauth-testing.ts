// The rules every OAuth store must keep, and what a test of an application needs to play the app that connects.
// Run the rules against a store of your own: `runOAuthStoreConformance("mine", async () => ({ store }))`.
import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { generateToken, hashToken } from "./crypto.ts";
import type {
  OAuthClientRecord,
  OAuthCodeRecord,
  OAuthGrantRecord,
  OAuthStore,
  OAuthTokenRecord,
} from "./oauth-store.ts";

/** A PKCE pair the way an app makes it: the verifier stays with the app, the S256 challenge goes in the request. */
export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = generateToken();
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export interface OAuthStoreConformanceSetup {
  /** A store over a clean place, or one whose rows no other test reads. */
  store: OAuthStore;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = new Date(Date.UTC(2030, 0, 1));
const later = (ms: number) => new Date(START.getTime() + ms);

function fixtures() {
  const unique = crypto.randomUUID();
  const client: OAuthClientRecord = {
    id: `client-${unique}`,
    kind: "registered",
    name: "Assistant",
    uri: "https://assistant.example",
    logoUri: null,
    redirectUris: ["https://assistant.example/callback"],
    createdAt: START,
    expiresAt: null,
    network: null,
  };
  const grant = (subject = `person-${unique}`): OAuthGrantRecord => ({
    id: crypto.randomUUID(),
    version: 1,
    subject,
    clientId: client.id,
    scopes: ["read", "write"],
    resource: "https://app.example/mcp",
    createdAt: START,
    lastUsedAt: null,
    revokedAt: null,
    expiresAt: later(180 * DAY),
  });
  const token = (
    kind: OAuthTokenRecord["kind"],
    grantId: string,
    expiresAt = later(HOUR),
  ): OAuthTokenRecord => ({
    hash: hashToken(generateToken()),
    kind,
    grantId,
    expiresAt,
    usedAt: null,
  });
  const code = (subject: string): OAuthCodeRecord => ({
    hash: hashToken(generateToken()),
    clientId: client.id,
    subject,
    redirectUri: client.redirectUris[0] as string,
    scopes: ["read"],
    resource: "https://app.example/mcp",
    challenge: createPkcePair().challenge,
    expiresAt: later(60_000),
    usedAt: null,
    grantId: null,
  });
  return { client, grant, token, code };
}

/** Declares the rules of the OAuth store against `setup`, in the file of the test that calls it. */
export function runOAuthStoreConformance(
  name: string,
  setup: () => Promise<OAuthStoreConformanceSetup>,
  skip = false,
) {
  const suite = skip ? describe.skip : describe;
  suite(`oauth store conformance: ${name}`, () => {
    const issued = async () => {
      const { store } = await setup();
      const f = fixtures();
      await store.saveClient(f.client);
      const grant = f.grant();
      const access = f.token("access", grant.id);
      const refresh = f.token("refresh", grant.id, later(30 * DAY));
      const code = f.code(grant.subject);
      await store.insertCode(code);
      await store.takeCode(code.hash, START);
      await store.createGrant(grant, [access, refresh], code.hash);
      return { store, f, grant, access, refresh, code };
    };

    test("a client is saved, replaced by id and counted while it registered itself and no grant uses it", async () => {
      const { store } = await setup();
      const { client } = fixtures();
      const before = await store.countUnusedRegisteredClients();
      await store.saveClient(client);
      expect(await store.findClient(client.id)).toEqual(client);
      await store.saveClient({
        ...client,
        name: "Renamed",
        redirectUris: ["https://other.example/cb"],
      });
      expect(await store.findClient(client.id)).toMatchObject({
        name: "Renamed",
        redirectUris: ["https://other.example/cb"],
      });
      expect(await store.countUnusedRegisteredClients()).toBe(before + 1);
      expect(await store.findClient("unknown")).toBeNull();
    });

    test("a code is spent by exactly one caller, and the next one is told it was reused", async () => {
      const { store } = await setup();
      const f = fixtures();
      const code = f.code("person");
      await store.insertCode(code);
      const calls = await Promise.all(
        Array.from({ length: 5 }, () => store.takeCode(code.hash, START)),
      );
      expect(calls.filter((call) => call && !call.reused)).toHaveLength(1);
      expect(calls.filter((call) => call?.reused)).toHaveLength(4);
      expect(await store.takeCode(hashToken("nobody"), START)).toBeNull();
    });

    test("a grant and its tokens are written together and tied to the code that made them", async () => {
      const { store, grant, access, code } = await issued();
      expect(await store.findGrant(grant.id)).toEqual(grant);
      const found = await store.findToken(access.hash);
      expect(found?.token).toEqual(access);
      expect(found?.grant.id).toBe(grant.id);
      expect((await store.takeCode(code.hash, START))?.code.grantId).toBe(grant.id);
      expect(await store.findToken(hashToken("nothing"))).toBeNull();
    });

    test("a code presented again before its grant is written makes no grant", async () => {
      const { store } = await setup();
      const f = fixtures();
      await store.saveClient(f.client);
      const grant = f.grant();
      const access = f.token("access", grant.id);
      const code = f.code(grant.subject);
      await store.insertCode(code);
      await store.takeCode(code.hash, START);
      expect(await store.takeCode(code.hash, START)).toMatchObject({
        reused: true,
        code: { grantId: null },
      });
      expect(await store.createGrant(grant, [access], code.hash)).toBe(false);
      expect(await store.findGrant(grant.id)).toBeNull();
      expect(await store.findToken(access.hash)).toBeNull();
    });

    test("a refresh token is spent by exactly one caller, which writes the next pair; the other is told it was reused", async () => {
      const { store, f, grant, refresh } = await issued();
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          store.rotateRefresh(refresh.hash, later(HOUR / 2), (current) => [
            f.token("access", current.id),
            f.token("refresh", current.id, later(30 * DAY)),
          ]),
        ),
      );
      expect(results.filter((result) => result.status === "rotated")).toHaveLength(1);
      expect(results.filter((result) => result.status === "reused")).toEqual(
        Array.from({ length: 3 }, () => ({ status: "reused", grantId: grant.id })),
      );
      expect((await store.findToken(refresh.hash))?.token.usedAt).not.toBeNull();
    });

    test("a refresh token of an ended grant, an expired one or an access token rotates nothing", async () => {
      const { store, f, grant, access, refresh } = await issued();
      const build = (current: OAuthGrantRecord) => [f.token("access", current.id)];
      expect((await store.rotateRefresh(access.hash, START, build)).status).toBe("unknown");
      expect((await store.rotateRefresh(refresh.hash, later(31 * DAY), build)).status).toBe(
        "unknown",
      );
      expect((await store.rotateRefresh(hashToken("x"), START, build)).status).toBe("unknown");
      await store.revokeGrant(grant.id, START);
      expect((await store.rotateRefresh(refresh.hash, START, build)).status).toBe("unknown");
    });

    test("a grant is listed for its person only, until it ends or expires", async () => {
      const { store, f, grant } = await issued();
      const other = f.grant("somebody-else");
      await store.createGrant(other, [], hashToken("no code"));
      expect((await store.listGrants(grant.subject, START)).map((entry) => entry.id)).toEqual([
        grant.id,
      ]);
      expect(await store.listGrants(grant.subject, later(181 * DAY))).toEqual([]);
    });

    test("ending a grant removes its tokens, raises its version and works once, for its own person only", async () => {
      const { store, grant, access, refresh } = await issued();
      expect(await store.revokeGrant(grant.id, START, "somebody-else")).toBeNull();
      const ended = await store.revokeGrant(grant.id, later(HOUR), grant.subject);
      expect(ended).toMatchObject({ id: grant.id, revokedAt: later(HOUR), version: 2 });
      expect(await store.findToken(access.hash)).toBeNull();
      expect(await store.findToken(refresh.hash)).toBeNull();
      expect(await store.revokeGrant(grant.id, later(HOUR))).toBeNull();
      expect(await store.listGrants(grant.subject, START)).toEqual([]);
    });

    test("touching a grant records the use and raises the version", async () => {
      const { store, grant } = await issued();
      const touched = await store.touchGrant(grant.id, later(HOUR));
      expect(touched).toMatchObject({ lastUsedAt: later(HOUR), version: 2 });
      expect(await store.touchGrant("unknown", START)).toBeNull();
    });

    test("ending every grant of a person leaves the others alone", async () => {
      const { store, f, grant } = await issued();
      const other = f.grant("somebody-else");
      await store.createGrant(other, [], hashToken("no code"));
      const ended = await store.revokeGrantsOf(grant.subject, START);
      expect(ended.map((entry) => entry.id)).toEqual([grant.id]);
      expect((await store.findGrant(other.id))?.revokedAt).toBeNull();
    });

    test("ending every grant of a person voids the codes they were given, spent or not, and nobody else's", async () => {
      const { store } = await setup();
      const f = fixtures();
      await store.saveClient(f.client);
      const mine = f.grant();
      const [waiting, taken, other] = [f.code(mine.subject), f.code(mine.subject), f.code("other")];
      for (const code of [waiting, taken, other]) await store.insertCode(code);
      await store.takeCode(taken.hash, START);
      await store.revokeGrantsOf(mine.subject, START);
      expect(await store.takeCode(waiting.hash, START)).toMatchObject({ reused: true });
      expect(await store.createGrant(mine, [], taken.hash)).toBe(false);
      expect(await store.takeCode(other.hash, START)).toMatchObject({ reused: false });
    });

    test("a grant written while the person is being revoked never stays live", async () => {
      const { store } = await setup();
      for (let round = 0; round < 10; round += 1) {
        const f = fixtures();
        await store.saveClient(f.client);
        const grant = f.grant();
        const code = f.code(grant.subject);
        await store.insertCode(code);
        await store.takeCode(code.hash, START);
        await Promise.all([
          store.createGrant(grant, [], code.hash),
          store.revokeGrantsOf(grant.subject, START),
        ]);
        expect(await store.listGrants(grant.subject, START)).toEqual([]);
      }
    });

    test("unused registered clients are counted and evicted per network, oldest first, and only those old enough", async () => {
      const { store } = await setup();
      const network = `net-${crypto.randomUUID()}`;
      const other = `net-${crypto.randomUUID()}`;
      const make = (at: number, from: string) => ({
        ...fixtures().client,
        id: `client-${crypto.randomUUID()}`,
        createdAt: later(at),
        network: from,
      });
      const [oldest, middle, fresh, elsewhere] = [
        make(0, network),
        make(HOUR, network),
        make(3 * HOUR, network),
        make(0, other),
      ] as const;
      for (const client of [oldest, middle, fresh, elsewhere]) await store.saveClient(client);
      expect(await store.countUnusedRegisteredClients(network)).toBe(3);
      expect(await store.countUnusedRegisteredClients(other)).toBe(1);
      // One of the three, the oldest, of that network only, and none that is not old enough.
      expect(await store.evictUnusedRegisteredClients(later(2 * HOUR), 1, network)).toBe(1);
      expect(await store.findClient(oldest.id)).toBeNull();
      expect(await store.findClient(middle.id)).not.toBeNull();
      expect(await store.findClient(elsewhere.id)).not.toBeNull();
      expect(await store.evictUnusedRegisteredClients(later(HOUR), 5, network)).toBe(0);
      expect(await store.findClient(fresh.id)).not.toBeNull();
      expect(await store.findClient(oldest.id)).toBeNull();
    });

    test("a client a grant uses is never evicted, and a grant is refused for a client that is gone", async () => {
      const { store } = await setup();
      const f = fixtures();
      const network = `net-${crypto.randomUUID()}`;
      await store.saveClient({ ...f.client, network });
      const grant = f.grant();
      const code = f.code(grant.subject);
      await store.insertCode(code);
      expect(await store.createGrant(grant, [], code.hash)).toBe(true);
      expect(await store.evictUnusedRegisteredClients(later(10 * DAY), 100, network)).toBe(0);
      expect(await store.findClient(f.client.id)).not.toBeNull();
      const gone = fixtures();
      const orphan = gone.grant();
      expect(await store.createGrant(orphan, [], hashToken("no code"))).toBe(false);
      expect(await store.findGrant(orphan.id)).toBeNull();
    });

    test("a consent request is claimed by exactly one caller, and forgotten by purge once it has expired", async () => {
      const { store } = await setup();
      const id = crypto.randomUUID();
      expect(await store.claimTicket(id, later(HOUR))).toBe(true);
      expect(await store.claimTicket(id, later(HOUR))).toBe(false);
      await store.purge(later(2 * HOUR), later(2 * HOUR));
      expect(await store.claimTicket(id, later(3 * HOUR))).toBe(true);
    });

    test("registered clients no grant uses leave at their own, shorter horizon and stop counting; a used one stays", async () => {
      const { store, f } = await issued();
      const idle = { ...fixtures().client, id: `idle-${crypto.randomUUID()}` };
      await store.saveClient(idle);
      const before = await store.countUnusedRegisteredClients();
      await store.purge(later(0), later(HOUR));
      expect(await store.findClient(idle.id)).toBeNull();
      expect(await store.countUnusedRegisteredClients()).toBe(before - 1);
      expect(await store.findClient(f.client.id)).not.toBeNull();
    });

    test("purge removes what stopped counting and keeps what a grant still needs", async () => {
      const { store, f, grant, access } = await issued();
      const idle = fixtures().client;
      await store.saveClient({ ...idle, id: `idle-${crypto.randomUUID()}` });
      await store.purge(later(2 * DAY), later(2 * DAY));
      expect(await store.findToken(access.hash)).toBeNull(); // expired an hour in
      expect(await store.findGrant(grant.id)).not.toBeNull();
      expect(await store.findClient(f.client.id)).not.toBeNull(); // a grant uses it
      await store.revokeGrant(grant.id, START);
      await store.purge(later(2 * DAY), later(2 * DAY));
      expect(await store.findGrant(grant.id)).toBeNull();
      expect(await store.findClient(f.client.id)).toBeNull();
    });
  });
}
