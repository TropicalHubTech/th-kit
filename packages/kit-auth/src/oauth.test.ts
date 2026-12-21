import { describe, expect, test } from "bun:test";
import { AuthDeclarationError } from "./errors.ts";
import {
  defineOAuthServer,
  OAuthError,
  type OAuthDeclaration,
  type OAuthGrant,
  type OAuthRevocation,
} from "./oauth.ts";
import { createMemoryOAuthStore } from "./oauth-store.ts";
import { createPkcePair, runOAuthStoreConformance } from "./oauth-testing.ts";

runOAuthStoreConformance("memory", async () => ({ store: createMemoryOAuthStore() }));

const ISSUER = "https://app.example";
const RESOURCE = `${ISSUER}/mcp`;
const CALLBACK = "https://assistant.example/callback";
const DOCUMENT_URL = "https://assistant.example/client.json";
const MINUTE = 60_000;

type Params = Record<string, string>;

function setup(overrides: Partial<OAuthDeclaration> = {}) {
  let clock = Date.UTC(2030, 0, 1);
  const active = new Map([
    ["ana", true],
    ["bia", true],
  ]);
  const events: Array<{ kind: string; grant: OAuthGrant; reason?: OAuthRevocation }> = [];
  const documents = new Map<string, unknown>([
    [
      DOCUMENT_URL,
      {
        client_id: DOCUMENT_URL,
        client_name: "Assistant",
        redirect_uris: [CALLBACK, "http://localhost/callback"],
        token_endpoint_auth_method: "none",
      },
    ],
  ]);
  const server = defineOAuthServer({
    issuer: ISSUER,
    resources: [RESOURCE],
    scopes: ["read", "write"],
    secret: "s".repeat(40),
    store: createMemoryOAuthStore(),
    clientRegistration: {
      metadata: {
        fetch: (async (url: string) => {
          const document = documents.get(url);
          return document
            ? new Response(JSON.stringify(document), {
                headers: { "content-type": "application/json" },
              })
            : new Response("no", { status: 404 });
        }) as unknown as typeof fetch,
        resolveHost: async () => ["93.184.216.34"],
      },
    },
    currentSubject: (request) => request.headers.get("x-person"),
    redirectToSignIn: ({ returnTo }) =>
      new Response(null, {
        status: 302,
        headers: { location: `/sign-in?next=${encodeURIComponent(returnTo)}` },
      }),
    renderConsent: ({ ticket, details }) => Response.json({ ticket, details }),
    subjectStillActive: (subject) => active.get(subject) === true,
    onGrant: (grant) => void events.push({ kind: "grant", grant }),
    onUse: (grant) => void events.push({ kind: "use", grant }),
    onRevoke: (grant, reason) => void events.push({ kind: "revoke", grant, reason }),
    now: () => new Date(clock),
    ...overrides,
  });
  const peer = (address = "198.51.100.7") => ({ requestIP: () => ({ address }) });
  const call = (
    method: "GET" | "POST",
    path: string,
    init: { headers?: Record<string, string>; body?: string; address?: string } = {},
  ) => {
    const route = server.routes[path.split("?")[0] as string] as Record<
      string,
      (r: Request, s: ReturnType<typeof peer>) => Promise<Response>
    >;
    const handler = route?.[method];
    if (!handler) throw new Error(`no ${method} ${path}`);
    return handler(
      new Request(`${ISSUER}${path}`, {
        method,
        ...(init.headers ? { headers: init.headers } : {}),
        ...(init.body ? { body: init.body } : {}),
      }),
      peer(init.address),
    );
  };
  const form = (params: Params) => ({
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const register = async (redirectUris = [CALLBACK]) => {
    const response = await call("POST", "/oauth/register", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: redirectUris, client_name: "Assistant" }),
    });
    return { response, body: (await response.json()) as Record<string, string> };
  };
  const authorizeRequest = (params: Params, person?: string) =>
    server.routes["/oauth/authorize"] &&
    call("GET", `/oauth/authorize?${new URLSearchParams(params)}`, {
      headers: person ? { "x-person": person } : {},
    });
  const base = (clientId: string, challenge: string, more: Params = {}): Params => ({
    response_type: "code",
    client_id: clientId,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-1",
    resource: RESOURCE,
    ...more,
  });
  /** The whole way to a code: the person sees the consent, allows `scopes`, the browser lands on the redirect. */
  const getCode = async (
    clientId: string,
    challenge: string,
    options: { person?: string; scopes?: string[]; more?: Params } = {},
  ) => {
    const person = options.person ?? "ana";
    const page = (await (await authorizeRequest(
      base(clientId, challenge, options.more),
      person,
    ))!.json()) as {
      ticket: string;
    };
    const { redirectTo } = await server.decide({
      ticket: page.ticket,
      subject: person,
      approve: true,
      ...(options.scopes ? { scopes: options.scopes } : {}),
    });
    const url = new URL(redirectTo);
    return { code: url.searchParams.get("code") as string, url };
  };
  const token = async (params: Params) => {
    const response = await call("POST", "/oauth/token", form(params));
    return { response, body: (await response.json()) as Record<string, string | number> };
  };
  const exchange = (clientId: string, code: string, verifier: string, more: Params = {}) =>
    token({
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: CALLBACK,
      code_verifier: verifier,
      ...more,
    });
  /** A connected app: registered, allowed by `ana`, and exchanged. */
  const connect = async (options: { scopes?: string[] } = {}) => {
    const { body } = await register();
    const pkce = createPkcePair();
    const { code } = await getCode(body.client_id as string, pkce.challenge, options);
    const issued = await exchange(body.client_id as string, code, pkce.verifier);
    return {
      clientId: body.client_id as string,
      access: issued.body.access_token as string,
      refresh: issued.body.refresh_token as string,
      issued,
    };
  };
  const refresh = (clientId: string, refreshToken: string) =>
    token({ grant_type: "refresh_token", client_id: clientId, refresh_token: refreshToken });
  return {
    server,
    events,
    active,
    documents,
    call,
    form,
    register,
    authorizeRequest,
    base,
    getCode,
    token,
    exchange,
    connect,
    refresh,
    advance: (ms: number) => void (clock += ms),
  };
}

describe("discovery", () => {
  test("the documents say where everything is, that only S256 is accepted and that apps may identify by URL or register", async () => {
    const { server, call } = setup();
    const authorization = await (
      await call("GET", "/.well-known/oauth-authorization-server")
    ).json();
    expect(authorization).toMatchObject({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth/authorize`,
      token_endpoint: `${ISSUER}/oauth/token`,
      registration_endpoint: `${ISSUER}/oauth/register`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
    for (const path of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
    ])
      expect(await (await call("GET", path)).json()).toMatchObject({
        resource: RESOURCE,
        authorization_servers: [ISSUER],
      });
    expect(server.resourceMetadataUrl()).toBe(`${ISSUER}/.well-known/oauth-protected-resource/mcp`);
  });
});

describe("the whole way, with PKCE", () => {
  test("a person allows an app, which gets tokens that name the person, renews them, and a copied refresh token ends everything", async () => {
    const t = setup();
    const { body: registered } = await t.register();
    const clientId = registered.client_id as string;
    const pkce = createPkcePair();

    // Not signed in: sent to sign in, then back to the very same request.
    const asked = t.base(clientId, pkce.challenge);
    const redirected = (await t.authorizeRequest(asked))!;
    expect(redirected.status).toBe(302);
    const returnTo = new URL(redirected.headers.get("location") as string, ISSUER).searchParams.get(
      "next",
    );
    expect(returnTo).toBe(`/oauth/authorize?${new URLSearchParams(asked)}`);

    const { code, url } = await t.getCode(clientId, pkce.challenge, { scopes: ["read"] });
    expect(url.origin + url.pathname).toBe(CALLBACK);
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("iss")).toBe(ISSUER);

    const issued = await t.exchange(clientId, code, pkce.verifier);
    expect(issued.response.status).toBe(200);
    expect(issued.response.headers.get("cache-control")).toBe("no-store");
    expect(issued.body).toMatchObject({ token_type: "Bearer", expires_in: 900, scope: "read" });
    const { access_token: access, refresh_token: first } = issued.body as Record<string, string>;
    expect(await t.server.verifyAccessToken(access as string)).toMatchObject({
      subject: "ana",
      scopes: ["read"],
      clientId,
    });
    expect(
      await t.server.verifyAccessToken(
        new Request(RESOURCE, { headers: { authorization: `Bearer ${access}` } }),
      ),
    ).not.toBeNull();

    // A renewal gives a new pair; the first refresh token is spent.
    t.advance(MINUTE);
    const renewed = await t.refresh(clientId, first as string);
    expect(renewed.response.status).toBe(200);
    const second = renewed.body.refresh_token as string;
    expect(second).not.toBe(first);
    expect(await t.server.verifyAccessToken(renewed.body.access_token as string)).not.toBeNull();

    // The first one again: somebody copied it, so nobody keeps what it made.
    const replay = await t.refresh(clientId, first as string);
    expect(replay.response.status).toBe(400);
    expect(replay.body.error).toBe("invalid_grant");
    expect(await t.server.verifyAccessToken(renewed.body.access_token as string)).toBeNull();
    expect((await t.refresh(clientId, second)).body.error).toBe("invalid_grant");
    expect(await t.server.listGrants("ana")).toEqual([]);
    expect(t.events.map((event) => event.kind + (event.reason ? `:${event.reason}` : ""))).toEqual([
      "grant",
      "use",
      "revoke:reuse",
    ]);
  });

  test("an app that identifies itself by the URL of its document is read once and shown by that host", async () => {
    const t = setup();
    const pkce = createPkcePair();
    const response = (await t.authorizeRequest(t.base(DOCUMENT_URL, pkce.challenge), "ana"))!;
    const page = (await response.json()) as {
      details: { client: Record<string, unknown>; redirectHost: string };
    };
    expect(page.details.client).toMatchObject({
      id: DOCUMENT_URL,
      name: "Assistant",
      kind: "metadata",
      host: "assistant.example",
    });
    expect(page.details.redirectHost).toBe("assistant.example");
    const { code } = await t.getCode(DOCUMENT_URL, pkce.challenge);
    expect((await t.exchange(DOCUMENT_URL, code, pkce.verifier)).response.status).toBe(200);
  });
});

describe("the client documents", () => {
  test("a document that does not name itself, carries a secret, or sits on a private address is not an app", async () => {
    const t = setup();
    const { challenge } = createPkcePair();
    t.documents.set(DOCUMENT_URL, {
      client_id: "https://other.example/c.json",
      redirect_uris: [CALLBACK],
    });
    expect((await t.authorizeRequest(t.base(DOCUMENT_URL, challenge), "ana"))!.status).toBe(400);
    t.documents.set(DOCUMENT_URL, {
      client_id: DOCUMENT_URL,
      redirect_uris: [CALLBACK],
      client_secret: "x",
    });
    expect((await t.authorizeRequest(t.base(DOCUMENT_URL, challenge), "ana"))!.status).toBe(400);

    const privateHost = setup({
      clientRegistration: {
        metadata: {
          resolveHost: async () => ["10.0.0.5"],
          fetch: (async () => new Response("{}")) as unknown as typeof fetch,
        },
      },
    });
    const response = (await privateHost.authorizeRequest(
      privateHost.base(DOCUMENT_URL, challenge),
      "ana",
    ))!;
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error_description: string }).error_description).toMatch(
      /public address/,
    );
  });

  test("only hosts that are allowed may identify apps, when the declaration limits them", async () => {
    const t = setup({
      clientRegistration: {
        metadata: {
          allowHosts: ["claude.ai"],
          fetch: fetch,
          resolveHost: async () => ["93.184.216.34"],
        },
      },
    });
    const response = (await t.authorizeRequest(
      t.base(DOCUMENT_URL, createPkcePair().challenge),
      "ana",
    ))!;
    expect(response.status).toBe(400);
  });
});

describe("what the app is held to", () => {
  test("a wrong verifier ends the code: the right one cannot be used afterwards", async () => {
    const t = setup();
    const { body } = await t.register();
    const clientId = body.client_id as string;
    const pkce = createPkcePair();
    const { code } = await t.getCode(clientId, pkce.challenge);
    const wrong = await t.exchange(clientId, code, createPkcePair().verifier);
    expect(wrong.body.error).toBe("invalid_grant");
    expect((await t.exchange(clientId, code, pkce.verifier)).body.error).toBe("invalid_grant");
  });

  test("a request without S256 is refused back to the app, never with a code", async () => {
    const t = setup();
    const { body } = await t.register();
    for (const bad of [
      { code_challenge_method: "plain" },
      { code_challenge_method: "" },
      { code_challenge: "short" },
    ]) {
      const response = (await t.authorizeRequest(
        t.base(body.client_id as string, createPkcePair().challenge, bad),
        "ana",
      ))!;
      const location = new URL(response.headers.get("location") as string);
      expect(location.searchParams.get("error")).toBe("invalid_request");
      expect(location.searchParams.get("code")).toBeNull();
      expect(location.searchParams.get("state")).toBe("state-1");
    }
  });

  test("a code is single use and a second use ends the grant it made", async () => {
    const t = setup();
    const { body } = await t.register();
    const clientId = body.client_id as string;
    const pkce = createPkcePair();
    const { code } = await t.getCode(clientId, pkce.challenge);
    const first = await t.exchange(clientId, code, pkce.verifier);
    expect(first.response.status).toBe(200);
    const again = await t.exchange(clientId, code, pkce.verifier);
    expect(again.body.error).toBe("invalid_grant");
    expect(await t.server.verifyAccessToken(first.body.access_token as string)).toBeNull();
    expect(t.events.at(-1)).toMatchObject({ kind: "revoke", reason: "code_reuse" });
  });

  test("a code that waited too long is no code", async () => {
    const t = setup();
    const { body } = await t.register();
    const pkce = createPkcePair();
    const { code } = await t.getCode(body.client_id as string, pkce.challenge);
    t.advance(MINUTE + 1);
    expect((await t.exchange(body.client_id as string, code, pkce.verifier)).body.error).toBe(
      "invalid_grant",
    );
  });

  test("a code is for one app and one redirect address", async () => {
    const t = setup();
    const { body: first } = await t.register();
    const { body: second } = await t.register();
    const pkce = createPkcePair();
    const { code } = await t.getCode(first.client_id as string, pkce.challenge);
    expect((await t.exchange(second.client_id as string, code, pkce.verifier)).body.error).toBe(
      "invalid_grant",
    );
    const other = await t.getCode(first.client_id as string, pkce.challenge);
    expect(
      (
        await t.exchange(first.client_id as string, other.code, pkce.verifier, {
          redirect_uri: "https://evil.example/cb",
        })
      ).body.error,
    ).toBe("invalid_grant");
  });

  test("a redirect address the app did not register is never redirected to; one on the machine itself may take any port", async () => {
    const t = setup();
    const { body } = await t.register(["http://localhost/callback"]);
    const { challenge } = createPkcePair();
    const clientId = body.client_id as string;
    const evil = (await t.authorizeRequest(
      t.base(clientId, challenge, { redirect_uri: "https://evil.example/cb" }),
      "ana",
    ))!;
    expect(evil.status).toBe(400);
    expect(evil.headers.get("location")).toBeNull();
    const moved = (await t.authorizeRequest(
      t.base(clientId, challenge, { redirect_uri: "http://localhost:3118/callback" }),
      "ana",
    ))!;
    expect(moved.status).toBe(200);
    const elsewhere = (await t.authorizeRequest(
      t.base(clientId, challenge, { redirect_uri: "http://localhost:3118/other" }),
      "ana",
    ))!;
    expect(elsewhere.status).toBe(400);
  });

  test("registration takes only https or localhost addresses without fragments, and gives a public client", async () => {
    const t = setup();
    for (const bad of [
      "http://assistant.example/cb",
      "https://assistant.example/cb#part",
      "javascript:alert(1)",
      "https://user:pass@assistant.example/cb",
      "not a url",
    ]) {
      const { response, body } = await t.register([bad]);
      expect(response.status).toBe(400);
      expect(body.error).toBe("invalid_redirect_uri");
    }
    const { response, body } = await t.register(["http://127.0.0.1/callback"]);
    expect(response.status).toBe(201);
    expect(body.token_endpoint_auth_method).toBe("none");
  });

  test("a token is for the resource it was asked for, and opens no other", async () => {
    const t = setup({ resources: [RESOURCE, `${ISSUER}/other`] });
    const { body } = await t.register();
    const { challenge } = createPkcePair();
    const clientId = body.client_id as string;
    // With two resources the app must say which.
    const unclear = (await t.authorizeRequest(
      { ...t.base(clientId, challenge), resource: "" },
      "ana",
    ))!;
    expect(new URL(unclear.headers.get("location") as string).searchParams.get("error")).toBe(
      "invalid_target",
    );
    const stranger = (await t.authorizeRequest(
      t.base(clientId, challenge, { resource: "https://elsewhere.example/mcp" }),
      "ana",
    ))!;
    expect(new URL(stranger.headers.get("location") as string).searchParams.get("error")).toBe(
      "invalid_target",
    );

    const pkce = createPkcePair();
    const { code } = await t.getCode(clientId, pkce.challenge);
    const issued = await t.exchange(clientId, code, pkce.verifier);
    const access = issued.body.access_token as string;
    expect(await t.server.verifyAccessToken(access, { resource: RESOURCE })).not.toBeNull();
    expect(await t.server.verifyAccessToken(access, { resource: `${ISSUER}/other` })).toBeNull();
  });
});

describe("the person", () => {
  test("the consent request is only the person's own, untampered and unexpired", async () => {
    const t = setup();
    const { body } = await t.register();
    const pkce = createPkcePair();
    const page = (await (await t.authorizeRequest(
      t.base(body.client_id as string, pkce.challenge),
      "ana",
    ))!.json()) as {
      ticket: string;
    };
    const attempt = (ticket: string, subject: string) =>
      t.server.decide({ ticket, subject, approve: true });
    await expect(attempt(page.ticket, "bia")).rejects.toBeInstanceOf(OAuthError);
    await expect(attempt(`${page.ticket.slice(0, -2)}00`, "ana")).rejects.toBeInstanceOf(
      OAuthError,
    );
    await expect(attempt("garbage", "ana")).rejects.toBeInstanceOf(OAuthError);
    expect(await t.server.describe({ ticket: page.ticket, subject: "bia" })).toBeNull();
    expect(await t.server.describe({ ticket: page.ticket, subject: "ana" })).toMatchObject({
      scopes: ["read", "write"],
      resource: RESOURCE,
    });
    t.advance(11 * MINUTE);
    await expect(attempt(page.ticket, "ana")).rejects.toBeInstanceOf(OAuthError);
  });

  test("the person may allow less than was asked, never more, and refusing sends the app a refusal without a code", async () => {
    const t = setup();
    const { body } = await t.register();
    const clientId = body.client_id as string;
    const pkce = createPkcePair();
    const page = (await (await t.authorizeRequest(
      t.base(clientId, pkce.challenge, { scope: "read" }),
      "ana",
    ))!.json()) as {
      ticket: string;
    };
    await expect(
      t.server.decide({
        ticket: page.ticket,
        subject: "ana",
        approve: true,
        scopes: ["read", "write"],
      }),
    ).rejects.toMatchObject({ code: "invalid_scope" });
    await expect(
      t.server.decide({ ticket: page.ticket, subject: "ana", approve: true, scopes: [] }),
    ).rejects.toMatchObject({ code: "invalid_scope" });
    const refused = new URL(
      (await t.server.decide({ ticket: page.ticket, subject: "ana", approve: false })).redirectTo,
    );
    expect(refused.searchParams.get("error")).toBe("access_denied");
    expect(refused.searchParams.get("code")).toBeNull();
    const { code } = await t.getCode(clientId, pkce.challenge, { more: { scope: "read" } });
    expect((await t.exchange(clientId, code, pkce.verifier)).body.scope).toBe("read");
  });

  test("a person who no longer counts loses their tokens at once, and cannot renew them", async () => {
    const t = setup();
    const connected = await t.connect();
    expect(await t.server.verifyAccessToken(connected.access)).not.toBeNull();
    t.active.set("ana", false);
    expect(await t.server.verifyAccessToken(connected.access)).toBeNull();
    expect((await t.refresh(connected.clientId, connected.refresh)).body.error).toBe(
      "invalid_grant",
    );
    expect(t.events.at(-1)).toMatchObject({ kind: "revoke", reason: "inactive" });
    expect(await t.server.listGrants("ana")).toEqual([]);
  });

  test("taking a grant back kills its tokens at once, and only the person who gave it can", async () => {
    const t = setup();
    const connected = await t.connect();
    const [grant] = await t.server.listGrants("ana");
    expect(grant).toMatchObject({ clientName: "Assistant", scopes: ["read", "write"] });
    expect(await t.server.revokeGrant("bia", grant!.id)).toBeNull();
    expect(await t.server.verifyAccessToken(connected.access)).not.toBeNull();
    expect(await t.server.revokeGrant("ana", grant!.id)).toMatchObject({
      revokedAt: expect.any(Date),
    });
    expect(await t.server.verifyAccessToken(connected.access)).toBeNull();
    expect((await t.refresh(connected.clientId, connected.refresh)).body.error).toBe(
      "invalid_grant",
    );
    expect(await t.server.revokeGrant("ana", grant!.id)).toBeNull();
  });

  test("an access token stops counting when its time is up, and a renewal works until the grant itself ends", async () => {
    const t = setup({ lifetimes: { grantMs: 2 * 3_600_000 } });
    const connected = await t.connect();
    t.advance(16 * MINUTE);
    expect(await t.server.verifyAccessToken(connected.access)).toBeNull();
    const renewed = await t.refresh(connected.clientId, connected.refresh);
    expect(renewed.response.status).toBe(200);
    expect(await t.server.verifyAccessToken(renewed.body.access_token as string)).not.toBeNull();
    t.advance(2 * 3_600_000);
    expect(
      (await t.refresh(connected.clientId, renewed.body.refresh_token as string)).body.error,
    ).toBe("invalid_grant");
  });

  test("the app that asks to take a grant back can, with its own client id only, and the answer never tells what exists", async () => {
    const t = setup();
    const connected = await t.connect();
    const revoke = (clientId: string, tokenValue: string) =>
      t.call("POST", "/oauth/revoke", t.form({ client_id: clientId, token: tokenValue }));
    const { body: stranger } = await t.register();
    expect((await revoke(stranger.client_id as string, connected.refresh)).status).toBe(200);
    expect(await t.server.verifyAccessToken(connected.access)).not.toBeNull();
    expect((await revoke(connected.clientId, "not-a-token")).status).toBe(200);
    expect((await revoke(connected.clientId, connected.refresh)).status).toBe(200);
    expect(await t.server.verifyAccessToken(connected.access)).toBeNull();
  });
});

describe("the answers", () => {
  test("errors are RFC 6749 JSON, never a stack and never an echo of the secret", async () => {
    const t = setup();
    const wrongType = await t.call("POST", "/oauth/token", {
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(wrongType.status).toBe(400);
    expect(await wrongType.json()).toMatchObject({ error: "invalid_request" });
    const unsupported = await t.token({ grant_type: "password", client_id: "x" });
    expect(unsupported.body).toMatchObject({ error: "unsupported_grant_type" });
    const unknownClient = await t.token({
      grant_type: "authorization_code",
      client_id: "nobody",
      code: "secret-code",
    });
    expect(unknownClient.response.status).toBe(401);
    expect(unknownClient.body.error).toBe("invalid_client");
    expect(JSON.stringify(unknownClient.body)).not.toContain("secret-code");
  });

  test("registration and the token endpoint slow a network down that asks too often", async () => {
    const t = setup({ limits: { registerPerHour: 2, tokenPerMinute: 3 } });
    expect((await t.register()).response.status).toBe(201);
    expect((await t.register()).response.status).toBe(201);
    const refused = (await t.register()).response;
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    for (let attempt = 0; attempt < 3; attempt++) await t.token({ grant_type: "x" });
    expect((await t.token({ grant_type: "x" })).response.status).toBe(429);
    t.advance(MINUTE);
    expect((await t.token({ grant_type: "x" })).response.status).toBe(400);
    expect(
      (
        await t.call("POST", "/oauth/register", {
          address: "198.51.100.200",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ redirect_uris: [CALLBACK] }),
        })
      ).status,
    ).toBe(201);
  });

  test("the endpoints that need no cookie answer a request that Fetch Metadata calls cross-site", async () => {
    const t = setup();
    const response = await t.call("POST", "/oauth/register", {
      headers: { "content-type": "application/json", "sec-fetch-site": "cross-site" },
      body: JSON.stringify({ redirect_uris: [CALLBACK] }),
    });
    expect(response.status).toBe(201);
    const token = await t.call("POST", "/oauth/token", {
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "sec-fetch-site": "cross-site",
      },
      body: "grant_type=x",
    });
    expect(token.status).toBe(400);
  });

  test("a failing hook does not change what the app is told, and reaches onError", async () => {
    const errors: unknown[] = [];
    const t = setup({
      onGrant: () => {
        throw new Error("screen is down");
      },
      onError: (error) => void errors.push(error),
    });
    const connected = await t.connect();
    expect(connected.issued.response.status).toBe(200);
    expect(errors).toHaveLength(1);
  });
});

describe("the declaration", () => {
  const complete: OAuthDeclaration = {
    issuer: ISSUER,
    resources: [RESOURCE],
    scopes: ["read"],
    secret: "s".repeat(40),
    store: createMemoryOAuthStore(),
    currentSubject: () => null,
    redirectToSignIn: () => new Response(null),
    renderConsent: () => new Response(null),
    subjectStillActive: () => true,
  };
  test.each([
    [{ issuer: "http://app.example" }, /https/],
    [{ issuer: `${ISSUER}/path` }, /origin/],
    [{ resources: [] }, /resources/],
    [{ scopes: [] }, /scopes/],
    [{ scopes: ["a b"] }, /scope "a b"/],
    [{ scopes: ["offline_access"] }, /offline_access/],
    [{ secret: "short" }, /secret/],
    [{ clientRegistration: { metadata: false, dynamic: false } }, /both ways/],
    [{ lifetimes: { accessMs: 0 } }, /accessMs/],
    [{ defaultScopes: ["write"] }, /defaultScopes/],
  ] as Array<[Partial<OAuthDeclaration>, RegExp]>)(
    "%j fails at boot and says the fix",
    (change, message) => {
      expect(() => defineOAuthServer({ ...complete, ...change })).toThrow(AuthDeclarationError);
      expect(() => defineOAuthServer({ ...complete, ...change })).toThrow(message);
    },
  );
  test("localhost may be plain http, for the machine of a developer", () => {
    expect(() =>
      defineOAuthServer({
        ...complete,
        issuer: "http://localhost:3000",
        resources: ["http://localhost:3000/mcp"],
      }),
    ).not.toThrow();
  });
});
