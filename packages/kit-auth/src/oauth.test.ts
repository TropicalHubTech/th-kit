import { describe, expect, test } from "bun:test";
import { keyedHash } from "./crypto.ts";
import { AuthDeclarationError } from "./errors.ts";
import { fetchClientMetadata, isPublicAddress } from "./oauth-client.ts";
import {
  createMemoryRateLimiter,
  defineOAuthServer,
  OAuthError,
  purgeOAuth,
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

/** Where an error goes when nobody vouches for the address: nowhere by itself, and into the link of a page. */
async function offered(response: Response): Promise<URL> {
  expect(response.status).toBe(400);
  expect(response.headers.get("location")).toBeNull();
  const href = /<a href="([^"]*)"/.exec(await response.text())?.[1] ?? "";
  return new URL(href.replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code))));
}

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
  const register = async (redirectUris = [CALLBACK], address?: string) => {
    const response = await call("POST", "/oauth/register", {
      ...(address ? { address } : {}),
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
    // Whatever is wrong with the address, the app is told the same: nobody learns what this server can reach.
    expect(((await response.json()) as { error_description: string }).error_description).toBe(
      "The app could not be verified.",
    );
    const reasons: string[] = [];
    const reported = setup({
      onError: (error) => void reasons.push((error as Error).message),
      clientRegistration: {
        metadata: {
          resolveHost: async () => ["10.0.0.5"],
          fetch: (async () => new Response("{}")) as unknown as typeof fetch,
        },
      },
    });
    await reported.authorizeRequest(reported.base(DOCUMENT_URL, challenge), "ana");
    expect(reasons.join()).toMatch(/public address/);
  });

  test("grants a document lists beyond what this server gives are ignored, and the app still connects", async () => {
    const t = setup();
    const pkce = createPkcePair();
    t.documents.set(DOCUMENT_URL, {
      client_id: DOCUMENT_URL,
      client_name: "Assistant",
      redirect_uris: [CALLBACK],
      grant_types: [
        "authorization_code",
        "refresh_token",
        "urn:ietf:params:oauth:grant-type:jwt-bearer",
      ],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });
    const { code } = await t.getCode(DOCUMENT_URL, pkce.challenge);
    expect((await t.exchange(DOCUMENT_URL, code, pkce.verifier)).response.status).toBe(200);
    // A document that cannot take a code is still no app.
    const other = setup();
    other.documents.set(DOCUMENT_URL, {
      client_id: DOCUMENT_URL,
      redirect_uris: [CALLBACK],
      grant_types: ["urn:ietf:params:oauth:grant-type:jwt-bearer"],
    });
    const refused = (await other.authorizeRequest(
      other.base(DOCUMENT_URL, createPkcePair().challenge),
      "ana",
    ))!;
    expect(refused.status).toBe(400);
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
      const location = await offered(response);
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

  test("a code presented twice at the same moment gives tokens to nobody", async () => {
    let onCheck: (() => Promise<unknown>) | undefined;
    const t = setup({
      subjectStillActive: async () => {
        const hook = onCheck;
        onCheck = undefined;
        await hook?.();
        return true;
      },
    });
    const { body } = await t.register();
    const clientId = body.client_id as string;
    const pkce = createPkcePair();
    const { code } = await t.getCode(clientId, pkce.challenge);
    let second: Awaited<ReturnType<typeof t.exchange>> | undefined;
    // The first exchange has spent the code and has not written its grant yet.
    onCheck = async () => {
      second = await t.exchange(clientId, code, pkce.verifier);
    };
    const first = await t.exchange(clientId, code, pkce.verifier);
    expect([first.body.error, second?.body.error]).toEqual(["invalid_grant", "invalid_grant"]);
    expect(await t.server.listGrants("ana")).toEqual([]);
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
    expect((await offered(unclear)).searchParams.get("error")).toBe("invalid_target");
    const stranger = (await t.authorizeRequest(
      t.base(clientId, challenge, { resource: "https://elsewhere.example/mcp" }),
      "ana",
    ))!;
    expect((await offered(stranger)).searchParams.get("error")).toBe("invalid_target");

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
    // RFC 6749 section 5.2: 401 answers a client that authenticated in the header; ours are public.
    expect(unknownClient.response.status).toBe(400);
    expect(unknownClient.response.headers.get("www-authenticate")).toBeNull();
    expect(unknownClient.body.error).toBe("invalid_client");
    expect(JSON.stringify(unknownClient.body)).not.toContain("secret-code");
    const challenged = await t.call("POST", "/oauth/token", {
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: "Basic bm9ib2R5OnNlY3JldA==",
      },
      body: "grant_type=authorization_code&client_id=nobody&code=x",
    });
    expect(challenged.status).toBe(401);
    expect(challenged.headers.get("www-authenticate")).toContain("Basic");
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

  test("a hook that only tells the screens does not change what the app is told, and reaches onError", async () => {
    const errors: unknown[] = [];
    const t = setup({
      onUse: () => {
        throw new Error("screen is down");
      },
      onError: (error) => void errors.push(error),
    });
    const connected = await t.connect();
    expect(connected.issued.response.status).toBe(200);
    expect((await t.call("GET", "/.well-known/oauth-authorization-server")).status).toBe(200);
    expect(await t.server.verifyAccessToken(connected.access)).not.toBeNull();
    expect(errors).toHaveLength(1);
  });

  test("when the audit of a grant cannot be written, no token leaves and the grant is ended", async () => {
    const errors: unknown[] = [];
    let seen: OAuthGrant | null = null;
    const t = setup({
      onGrant: (grant) => {
        seen = grant;
        throw new Error("the audit table is down");
      },
      onError: (error) => void errors.push(error),
    });
    const { body } = await t.register();
    const pkce = createPkcePair();
    const { code } = await t.getCode(body.client_id as string, pkce.challenge);
    const issued = await t.exchange(body.client_id as string, code, pkce.verifier);
    expect(issued.response.status).toBe(503);
    expect(issued.body.access_token).toBeUndefined();
    expect(issued.body.refresh_token).toBeUndefined();
    expect(await t.server.listGrants("ana")).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(seen).not.toBeNull();
    // The code was spent: the app starts over.
    expect((await t.exchange(body.client_id as string, code, pkce.verifier)).body.error).toBe(
      "invalid_grant",
    );
  });
});

describe("the address of a document", () => {
  test.each([
    ["::ffff:7f00:1", false],
    ["::ffff:a00:1", false],
    ["::ffff:127.0.0.1", false],
    ["64:ff9b::7f00:1", false],
    ["64:ff9b::a9fe:a9fe", false],
    ["64:ff9b:1::1", false],
    ["2002:7f00:1::", false],
    ["::127.0.0.1", false],
    ["::7f00:1", false],
    ["::1", false],
    ["::", false],
    ["fec0::1", false],
    ["fe80::1", false],
    ["fc00::1", false],
    ["100::1", false],
    ["ff02::1", false],
    ["2001:db8::1", false],
    ["2001::1", false],
    ["192.88.99.1", false],
    ["100.64.0.1", false],
    ["198.18.0.1", false],
    ["0.1.2.3", false],
    ["240.0.0.1", false],
    ["255.255.255.255", false],
    ["169.254.169.254", false],
    ["10.0.0.1", false],
    ["2606:4700::1111", true],
    ["2a00:1450:4001::200e", true],
    ["64:ff9b::808:808", true],
    ["::ffff:8.8.8.8", true],
    ["8.8.8.8", true],
    ["93.184.216.34", true],
  ])("%s is public: %p", (address, isPublic) => {
    expect(isPublicAddress(address)).toBe(isPublic);
  });

  test("the name is resolved once, by the lookup the connection uses, and the connection goes to the address that was checked", async () => {
    const seen: string[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => {
        const host = request.headers.get("host") ?? "";
        seen.push(host);
        return Response.json({
          client_id: `http://${host}/client.json`,
          client_name: "Assistant",
          redirect_uris: [CALLBACK],
        });
      },
    });
    try {
      let resolutions = 0;
      const clientId = `http://doc.example.test:${server.port}/client.json`;
      const client = await fetchClientMetadata(
        clientId,
        {
          allowPrivateHosts: true,
          // The name means nothing to the system resolver: only an address from this hook can reach the server.
          resolveHost: async () => {
            resolutions += 1;
            return ["127.0.0.1"];
          },
        },
        new Date(),
      );
      expect(client.name).toBe("Assistant");
      expect(resolutions).toBe(1);
      expect(seen).toEqual([`doc.example.test:${server.port}`]);
    } finally {
      await server.stop(true);
    }
  });

  test("a name that resolves to a private address, in any form, never opens a connection", async () => {
    for (const address of ["127.0.0.1", "::ffff:7f00:1", "64:ff9b::7f00:1", "10.0.0.5"]) {
      let resolutions = 0;
      await expect(
        fetchClientMetadata(
          "https://rebinding.example/client.json",
          {
            resolveHost: async () => {
              resolutions += 1;
              return resolutions === 1 ? [address] : ["93.184.216.34"];
            },
          },
          new Date(),
        ),
      ).rejects.toThrow();
      expect(resolutions).toBe(1);
    }
  });

  test("reading documents has a limit of its own and a few at a time, apart from the token limit", async () => {
    const t = setup({ limits: { metadataFetchesPerMinute: 2, tokenPerMinute: 1000 } });
    const { challenge } = createPkcePair();
    const urls = [1, 2, 3].map((index) => `https://assistant.example/client-${index}.json`);
    for (const url of urls)
      t.documents.set(url, { client_id: url, redirect_uris: [CALLBACK], client_name: "A" });
    const statuses: number[] = [];
    for (const url of urls)
      statuses.push((await t.authorizeRequest(t.base(url, challenge), "ana"))!.status);
    expect(statuses).toEqual([200, 200, 503]);
    expect((await t.token({ grant_type: "x" })).response.status).toBe(400);
    t.advance(MINUTE);
    expect((await t.authorizeRequest(t.base(urls[2] as string, challenge), "ana"))!.status).toBe(
      200,
    );

    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const slow = setup({
      limits: { maxConcurrentMetadataFetches: 1 },
      clientRegistration: {
        metadata: {
          resolveHost: async () => ["93.184.216.34"],
          fetch: (async () => {
            await gate;
            return Response.json({
              client_id: urls[0],
              redirect_uris: [CALLBACK],
            });
          }) as unknown as typeof fetch,
        },
      },
    });
    const first = slow.authorizeRequest(slow.base(urls[0] as string, challenge), "ana")!;
    await Bun.sleep(20);
    expect(
      (await slow.authorizeRequest(slow.base(urls[1] as string, challenge), "ana"))!.status,
    ).toBe(503);
    release();
    expect((await first).status).toBe(200);
  });
});

describe("clean up", () => {
  test("apps registered and never allowed do not lock registration for good: the table empties by itself", async () => {
    const t = setup({ limits: { maxRegisteredClients: 2 } });
    expect((await t.register()).response.status).toBe(201);
    expect((await t.register()).response.status).toBe(201);
    expect((await t.register()).response.status).toBe(503);
    t.advance(8 * 24 * 60 * MINUTE);
    expect((await t.register()).response.status).toBe(201);
  });

  test("an app a person allowed is not counted against the cap, and survives the purge of the unused", async () => {
    const t = setup({ limits: { maxRegisteredClients: 1 } });
    const connected = await t.connect();
    expect((await t.register()).response.status).toBe(201);
    t.advance(8 * 24 * 60 * MINUTE);
    await t.server.purge();
    expect(await t.server.verifyAccessToken(connected.access)).toBeNull(); // 15 minutes
    expect((await t.refresh(connected.clientId, connected.refresh)).body.access_token).toBeString();
  });

  test("purge, run by a job with the store alone, removes expired codes, tokens and ended grants", async () => {
    const store = createMemoryOAuthStore();
    const t = setup({ store });
    const connected = await t.connect();
    const [grant] = await t.server.listGrants("ana");
    await t.server.revokeGrant("ana", (grant as OAuthGrant).id);
    t.advance(31 * 24 * 60 * MINUTE);
    await purgeOAuth(store, { now: new Date(Date.UTC(2030, 0, 1) + 31 * 24 * 60 * MINUTE) });
    expect(await store.findGrant((grant as OAuthGrant).id)).toBeNull();
    expect(await store.findClient(connected.clientId)).toBeNull();
  });
});

describe("what the request carries", () => {
  test("a request body larger than the limit is refused before it is read, by its length or by what arrives", async () => {
    const t = setup();
    const big = "a".repeat(20_000);
    const declared = await t.call("POST", "/oauth/token", {
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "content-length": "99999999",
      },
      body: "grant_type=x",
    });
    expect(declared.status).toBe(400);
    expect(await declared.json()).toMatchObject({ error: "invalid_request" });
    const streamed = await t.call("POST", "/oauth/token", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `grant_type=${big}`,
    });
    expect(streamed.status).toBe(400);
    const register = await t.call("POST", "/oauth/register", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ redirect_uris: [CALLBACK], client_name: big }),
    });
    expect(register.status).toBe(400);
    expect(await register.json()).toMatchObject({ error: "invalid_client_metadata" });
  });

  test("the page of consent cannot be put in a frame, and nothing can be reached by one", async () => {
    const t = setup();
    const { body } = await t.register();
    const { challenge } = createPkcePair();
    for (const response of [
      (await t.authorizeRequest(t.base(body.client_id as string, challenge)))!,
      (await t.authorizeRequest(t.base(body.client_id as string, challenge), "ana"))!,
      (await t.authorizeRequest(t.base("nobody", challenge), "ana"))!,
    ]) {
      expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
    }
  });

  test("the limits count in a store the application gives, so several processes can share them", async () => {
    const keys: string[] = [];
    const t = setup({
      rateLimiter: {
        hit: (key) => {
          keys.push(key);
          return key.startsWith("token:") ? 7 : 0;
        },
      },
    });
    const refused = await t.token({ grant_type: "x" });
    expect(refused.response.status).toBe(429);
    expect(refused.response.headers.get("retry-after")).toBe("7");
    expect((await t.register()).response.status).toBe(201);
    expect(keys.some((key) => key.startsWith("register:"))).toBe(true);
  });
});

describe("the consent request", () => {
  test("it is answered once: a second answer, allowing or refusing, is refused", async () => {
    const t = setup();
    const { body } = await t.register();
    const { challenge } = createPkcePair();
    const ticketOf = async () =>
      (
        (await (await t.authorizeRequest(
          t.base(body.client_id as string, challenge),
          "ana",
        ))!.json()) as {
          ticket: string;
        }
      ).ticket;
    const allowed = await ticketOf();
    await t.server.decide({ ticket: allowed, subject: "ana", approve: true });
    await expect(
      t.server.decide({ ticket: allowed, subject: "ana", approve: true }),
    ).rejects.toBeInstanceOf(OAuthError);
    await expect(
      t.server.decide({ ticket: allowed, subject: "ana", approve: false }),
    ).rejects.toBeInstanceOf(OAuthError);
    const refused = await ticketOf();
    await t.server.decide({ ticket: refused, subject: "ana", approve: false });
    await expect(
      t.server.decide({ ticket: refused, subject: "ana", approve: true }),
    ).rejects.toBeInstanceOf(OAuthError);
  });

  test("a scope that implies another is asked with it: an app that asks only for write can connect", async () => {
    const t = setup({ impliedScopes: { write: ["read"] } });
    const { body } = await t.register();
    const { challenge } = createPkcePair();
    const page = (await (await t.authorizeRequest(
      t.base(body.client_id as string, challenge, { scope: "write" }),
      "ana",
    ))!.json()) as { ticket: string; details: { scopes: string[] } };
    expect(page.details.scopes).toEqual(["read", "write"]);
    const { redirectTo } = await t.server.decide({
      ticket: page.ticket,
      subject: "ana",
      approve: true,
      scopes: ["read"],
    });
    expect(new URL(redirectTo).searchParams.get("code")).toBeString();
    expect(() => setup({ impliedScopes: { write: ["nothing"] } })).toThrow(AuthDeclarationError);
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

describe("registration that cannot be used to lock others out", () => {
  const OUTSIDER = "203.0.113.9";
  const STORE_LIMITS = {
    registerPerHour: 1000,
    maxUnusedAppsPerNetwork: 2,
    maxRegisteredClients: 4,
  };

  test("one network holds a few apps nobody allowed, and cannot stop another network from registering", async () => {
    const t = setup({ limits: STORE_LIMITS });
    expect((await t.register([CALLBACK], "198.51.100.7")).response.status).toBe(201);
    expect((await t.register([CALLBACK], "198.51.100.7")).response.status).toBe(201);
    expect((await t.register([CALLBACK], "198.51.100.7")).response.status).toBe(429);
    expect((await t.register([CALLBACK], OUTSIDER)).response.status).toBe(201);
    expect((await t.register([CALLBACK], "192.0.2.44")).response.status).toBe(201);
  });

  test("a network past its share replaces its own oldest once that is an hour old, never one that is fresh", async () => {
    const store = createMemoryOAuthStore();
    const t = setup({ limits: STORE_LIMITS, store });
    const first = (await t.register([CALLBACK], "198.51.100.7")).body.client_id as string;
    t.advance(30 * MINUTE);
    const second = (await t.register([CALLBACK], "198.51.100.7")).body.client_id as string;
    expect((await t.register([CALLBACK], "198.51.100.7")).response.status).toBe(429);
    t.advance(31 * MINUTE);
    expect((await t.register([CALLBACK], "198.51.100.7")).response.status).toBe(201);
    expect(await store.findClient(first)).toBeNull();
    expect(await store.findClient(second)).not.toBeNull();
  });

  test("a full table makes room by removing the oldest app nobody allowed, an hour old at least, and not before", async () => {
    const store = createMemoryOAuthStore();
    const t = setup({
      limits: { ...STORE_LIMITS, maxUnusedAppsPerNetwork: 100, maxRegisteredClients: 2 },
      store,
    });
    const oldest = (await t.register([CALLBACK], "198.51.100.1")).body.client_id as string;
    await t.register([CALLBACK], "198.51.100.2");
    expect((await t.register([CALLBACK], OUTSIDER)).response.status).toBe(503);
    t.advance(61 * MINUTE);
    expect((await t.register([CALLBACK], OUTSIDER)).response.status).toBe(201);
    expect(await store.findClient(oldest)).toBeNull();
  });

  test("the network that registered an app is kept with it", async () => {
    const store = createMemoryOAuthStore();
    const t = setup({ store });
    const { body } = await t.register([CALLBACK], "198.51.100.7");
    expect((await store.findClient(body.client_id as string))?.network).toBe("198.51.100.7");
  });
});

describe("only the documents that are named", () => {
  test("a declaration that names client ids reads those documents and no others on the same host", async () => {
    const other = "https://assistant.example/other.json";
    const t = setup({
      clientRegistration: {
        metadata: {
          allowClientIds: [DOCUMENT_URL],
          fetch: (async (url: string) =>
            Response.json({
              client_id: url,
              redirect_uris: [CALLBACK],
            })) as unknown as typeof fetch,
          resolveHost: async () => ["93.184.216.34"],
        },
      },
    });
    const { challenge } = createPkcePair();
    expect((await t.authorizeRequest(t.base(DOCUMENT_URL, challenge), "ana"))!.status).toBe(200);
    expect((await t.authorizeRequest(t.base(other, challenge), "ana"))!.status).toBe(400);
  });
});

describe("a host that is down for a moment", () => {
  test("is not an app that does not exist: no copy to show answers 503, a document that is wrong answers invalid_client", async () => {
    const down = setup({
      clientRegistration: {
        metadata: {
          fetch: (async () => {
            throw new Error("connection reset");
          }) as unknown as typeof fetch,
          resolveHost: async () => ["93.184.216.34"],
        },
      },
    });
    const { challenge } = createPkcePair();
    const failed = (await down.authorizeRequest(down.base(DOCUMENT_URL, challenge), "ana"))!;
    expect(failed.status).toBe(503);
    expect(((await failed.json()) as { error: string }).error).toBe("temporarily_unavailable");
    const broken = setup({
      clientRegistration: {
        metadata: {
          fetch: (async () => new Response("down", { status: 502 })) as unknown as typeof fetch,
          resolveHost: async () => ["93.184.216.34"],
        },
      },
    });
    expect(
      (await broken.authorizeRequest(broken.base(DOCUMENT_URL, challenge), "ana"))!.status,
    ).toBe(503);
    const missing = setup();
    const gone = (await missing.authorizeRequest(
      missing.base("https://assistant.example/none.json", challenge),
      "ana",
    ))!;
    expect(gone.status).toBe(400);
    expect(((await gone.json()) as { error: string }).error).toBe("invalid_client");
  });
});

describe("a request that cannot be carried", () => {
  test("a ticket or a way back that would not fit what an application accepts is refused to the app, not rendered", async () => {
    const long = `https://assistant.example/${"a".repeat(2000)}`;
    const medium = `https://assistant.example/${"a".repeat(600)}`;
    const t = setup();
    const { body } = await t.register([long, medium]);
    const clientId = body.client_id as string;
    const { challenge } = createPkcePair();
    const tooBig = (await t.authorizeRequest(
      { ...t.base(clientId, challenge, { state: "s".repeat(1000) }), redirect_uri: long },
      "ana",
    ))!;
    expect((await offered(tooBig)).searchParams.get("error")).toBe("invalid_request");
    const fits = (await t.authorizeRequest(
      { ...t.base(clientId, challenge), redirect_uri: medium },
      "ana",
    ))!;
    expect(fits.status).toBe(200);
    const noPerson = (await t.authorizeRequest(
      t.base(clientId, challenge, { redirect_uri: medium, filler: "x".repeat(4000) }),
    ))!;
    expect((await offered(noPerson)).searchParams.get("error")).toBe("invalid_request");
  });

  test("a ticket without the mark that makes it single use is not read, even when it is signed", async () => {
    const t = setup();
    const { body } = await t.register();
    const body64 = Buffer.from(
      JSON.stringify({
        c: body.client_id,
        r: CALLBACK,
        s: ["read"],
        st: null,
        ch: createPkcePair().challenge,
        res: RESOURCE,
        sub: "ana",
        exp: Date.UTC(2030, 0, 1) + 5 * MINUTE,
        j: 5,
      }),
    ).toString("base64url");
    const key = keyedHash("s".repeat(40), "oauth-ticket-key", ISSUER);
    const forged = `${body64}.${keyedHash(key, "ticket", body64)}`;
    expect(await t.server.describe({ ticket: forged, subject: "ana" })).toBeNull();
    await expect(
      t.server.decide({ ticket: forged, subject: "ana", approve: true }),
    ).rejects.toBeInstanceOf(OAuthError);
  });
});

describe("limiters and audit that fail", () => {
  test("a limiter that rejects or answers nonsense refuses, and the rejection is reported", async () => {
    const errors: unknown[] = [];
    let answer: () => unknown = () => {
      throw new Error("the shared counter is down");
    };
    const t = setup({
      rateLimiter: { hit: () => answer() as number },
      onError: (error) => void errors.push(error),
    });
    expect((await t.token({ grant_type: "x" })).response.status).toBe(429);
    expect((await t.register()).response.status).toBe(429);
    expect(errors.length).toBeGreaterThanOrEqual(2);
    for (const nonsense of [Number.NaN, "soon", undefined, Number.POSITIVE_INFINITY]) {
      answer = () => nonsense;
      expect((await t.token({ grant_type: "x" })).response.status).toBe(429);
    }
  });

  test("the memory limiter forgets its oldest key rather than grow past its cap", () => {
    const limiter = createMemoryRateLimiter();
    const at = new Date(Date.UTC(2030, 0, 1));
    expect(limiter.hit("first", 1, MINUTE, at)).toBe(0);
    expect(limiter.hit("first", 1, MINUTE, at)).toBeGreaterThan(0);
    for (let index = 0; index < 10_000; index += 1) limiter.hit(`key-${index}`, 1, MINUTE, at);
    expect(limiter.hit("first", 1, MINUTE, at)).toBe(0);
  });

  test("a grant that could not be recorded is revoked and the audit hears of it; when even that fails, it is reported at once", async () => {
    const reasons: Array<string | undefined> = [];
    const heard = setup({
      onGrant: () => {
        throw new Error("the audit table is down");
      },
      onRevoke: (_grant, reason) => void reasons.push(reason),
    });
    const first = await heard.register();
    const pkce = createPkcePair();
    const { code } = await heard.getCode(first.body.client_id as string, pkce.challenge);
    expect(
      (await heard.exchange(first.body.client_id as string, code, pkce.verifier)).response.status,
    ).toBe(503);
    expect(reasons).toEqual(["not_recorded"]);

    const errors: unknown[] = [];
    const inner = createMemoryOAuthStore();
    const stuck = setup({
      store: {
        ...inner,
        revokeGrant: async () => {
          throw new Error("the store is down");
        },
      },
      onGrant: () => {
        throw new Error("the audit table is down");
      },
      onError: (error) => void errors.push(error),
    });
    const second = await stuck.register();
    const pair = createPkcePair();
    const another = await stuck.getCode(second.body.client_id as string, pair.challenge);
    const answer = await stuck.exchange(
      second.body.client_id as string,
      another.code,
      pair.verifier,
    );
    expect(answer.response.status).toBe(503);
    expect(answer.body.access_token).toBeUndefined();
    expect(errors.map(String).join("\n")).toMatch(/could not be revoked/);
  });

  test("an app purged between the check and the grant is refused: no grant outlives its app", async () => {
    const inner = createMemoryOAuthStore();
    const t = setup({
      store: {
        ...inner,
        takeCode: async (hash, at) => {
          const taken = await inner.takeCode(hash, at);
          await inner.purge(new Date(0), new Date(Date.UTC(2031, 0, 1)));
          return taken;
        },
      },
    });
    const { body } = await t.register();
    const pkce = createPkcePair();
    const { code } = await t.getCode(body.client_id as string, pkce.challenge);
    const answer = await t.exchange(body.client_id as string, code, pkce.verifier);
    expect(answer.response.status).toBe(400);
    expect(answer.body.error).toBe("invalid_client");
    expect(answer.body.access_token).toBeUndefined();
    expect(await t.server.listGrants("ana")).toEqual([]);
  });
});

describe("an error does not send anybody to an address nobody vouched for", () => {
  const wrong = { response_type: "token" };

  test("an app that registered itself gets no redirect, signed in or not: the person is told and chooses", async () => {
    const t = setup();
    const { body } = await t.register();
    const clientId = body.client_id as string;
    const { challenge } = createPkcePair();
    for (const person of [undefined, "ana"]) {
      for (const bad of [wrong, { scope: "everything" }, { code_challenge: "" }]) {
        const response = (await t.authorizeRequest(t.base(clientId, challenge, bad), person))!;
        expect(response.headers.get("content-type")).toContain("text/html");
        expect(response.headers.get("x-frame-options")).toBe("DENY");
        expect(response.headers.get("referrer-policy")).toBe("no-referrer");
        const target = await offered(response);
        expect(target.origin).toBe("https://assistant.example");
        expect(target.searchParams.get("state")).toBe("state-1");
        expect(target.searchParams.get("iss")).toBe(ISSUER);
        expect(target.searchParams.get("error")).toBeTruthy();
      }
    }
    // A person who no longer counts is not sent there either.
    t.active.set("ana", false);
    const response = (await t.authorizeRequest(t.base(clientId, challenge), "ana"))!;
    expect((await offered(response)).searchParams.get("error")).toBe("access_denied");
  });
  test("what the request wrote is text on that page, never markup", async () => {
    const t = setup();
    const { body } = await t.register();
    const response = (await t.authorizeRequest(
      t.base(body.client_id as string, createPkcePair().challenge, {
        scope: '<img/src=x>"',
        state: '"><script>alert(1)</script>',
      }),
    ))!;
    const page = await response.text();
    expect(page).not.toContain("<img");
    expect(page).not.toContain("<script");
    expect(page).toContain("&#60;img");
  });
  test("a document anybody can host is not vouched for; one the declaration names is, and so is this machine", async () => {
    const { challenge } = createPkcePair();
    const anywhere = setup();
    const unnamed = (await anywhere.authorizeRequest(
      anywhere.base(DOCUMENT_URL, challenge, wrong),
    ))!;
    expect((await offered(unnamed)).searchParams.get("error")).toBe("unsupported_response_type");
    const local = (await anywhere.authorizeRequest(
      anywhere.base(DOCUMENT_URL, challenge, {
        ...wrong,
        redirect_uri: "http://localhost:3118/callback",
      }),
    ))!;
    expect(local.status).toBe(302);
    expect(local.headers.get("location")).toStartWith("http://localhost:3118/callback?error=");

    for (const named of [
      { allowClientIds: [DOCUMENT_URL] },
      { allowHosts: ["assistant.example"] },
    ]) {
      const t = setup({
        clientRegistration: {
          metadata: {
            ...named,
            fetch: (async () =>
              Response.json(anywhere.documents.get(DOCUMENT_URL))) as unknown as typeof fetch,
            resolveHost: async () => ["93.184.216.34"],
          },
        },
      });
      const response = (await t.authorizeRequest(t.base(DOCUMENT_URL, challenge, wrong)))!;
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toStartWith(`${CALLBACK}?error=`);
    }
  });
  test("the application may write that page itself", async () => {
    const t = setup({
      renderRedirectError: ({ request, client, ...details }) =>
        Response.json({ path: new URL(request.url).pathname, name: client.name, ...details }),
    });
    const { body } = await t.register();
    const response = (await t.authorizeRequest(
      t.base(body.client_id as string, createPkcePair().challenge, wrong),
    ))!;
    expect(response.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(await response.json()).toMatchObject({
      path: "/oauth/authorize",
      name: "Assistant",
      error: "unsupported_response_type",
      redirectHost: "assistant.example",
      redirectAppScheme: null,
    });
  });
});

describe("who made what onError is told", () => {
  const told = (overrides: Partial<OAuthDeclaration> = {}) => {
    const faults: string[] = [];
    const t = setup({
      onError: (_error, context) => void faults.push(context.fault),
      ...overrides,
    });
    return { t, faults };
  };
  const failing = (fetching: () => Promise<Response>): Partial<OAuthDeclaration> => ({
    clientRegistration: {
      metadata: {
        fetch: fetching as unknown as typeof fetch,
        resolveHost: async () => ["93.184.216.34"],
      },
    },
  });

  test("a document that is wrong, missing or unreachable is the request's", async () => {
    const { challenge } = createPkcePair();
    for (const fetching of [
      async () => new Response("no", { status: 404 }),
      async () => Response.json({ client_id: "https://other.example/c.json" }),
      async () => {
        throw Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" });
      },
    ]) {
      const { t, faults } = told(failing(fetching));
      await t.authorizeRequest(t.base(DOCUMENT_URL, challenge));
      expect(faults).toEqual(["client"]);
    }
    const { t, faults } = told({
      clientRegistration: {
        metadata: {
          resolveHost: async () => {
            throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
          },
        },
      },
    });
    await t.authorizeRequest(t.base(DOCUMENT_URL, challenge));
    expect(faults).toEqual(["client"]);
  });
  test("a store or a hook that fails is the server's, also after the document was read", async () => {
    const { challenge } = createPkcePair();
    const store = createMemoryOAuthStore();
    const saving = told({
      store: {
        ...store,
        saveClient: async () => {
          throw new Error("the database is down");
        },
      },
    });
    const response = (await saving.t.authorizeRequest(saving.t.base(DOCUMENT_URL, challenge)))!;
    expect(response.status).toBe(503);
    expect(saving.faults).toEqual(["server"]);
    const signing = told({
      currentSubject: () => {
        throw new Error("the sessions are down");
      },
    });
    await signing.t.authorizeRequest(signing.t.base(DOCUMENT_URL, challenge));
    expect(signing.faults).toEqual(["server"]);
  });
  test("a body that stops arriving is the request's", async () => {
    const { t, faults } = told();
    for (const path of ["/oauth/token", "/oauth/register"]) {
      const route = t.server.routes[path] as unknown as {
        POST: (request: Request, server: { requestIP(): null }) => Promise<Response>;
      };
      const body = new ReadableStream({
        pull(controller) {
          controller.error(new Error("connection reset"));
        },
      });
      const response = await route.POST(
        new Request(`${ISSUER}${path}`, {
          method: "POST",
          body,
          headers: {
            "content-type":
              path === "/oauth/token" ? "application/x-www-form-urlencoded" : "application/json",
          },
        }),
        { requestIP: () => null },
      );
      expect(response.status).toBe(400);
    }
    expect(faults).toEqual(["client", "client"]);
  });
});

describe("the own scheme of a native app", () => {
  const APP_CALLBACK = "cursor://anysphere.cursor-mcp/oauth/callback";
  const allowing = (appSchemes: string[] = ["cursor", "com.example.app"]) => ({
    clientRegistration: { dynamic: { appSchemes } },
  });

  test("is refused unless the declaration names it", async () => {
    for (const overrides of [{}, allowing(["vscode"])]) {
      const { response, body } = await setup(overrides).register([APP_CALLBACK]);
      expect(response.status).toBe(400);
      expect(body.error).toBe("invalid_redirect_uri");
    }
  });
  test("when named, a registered app goes the whole way with it, and the person is told it is an app", async () => {
    for (const callback of [APP_CALLBACK, "com.example.app:/oauth2redirect"]) {
      const t = setup(allowing());
      const { response, body } = await t.register([callback]);
      expect(response.status).toBe(201);
      const clientId = body.client_id as string;
      const pkce = createPkcePair();
      const asked = (await t.authorizeRequest(
        t.base(clientId, pkce.challenge, { redirect_uri: callback }),
        "ana",
      ))!;
      const page = (await asked.json()) as { ticket: string; details: Record<string, unknown> };
      const scheme = callback.split(":")[0] as string;
      // Whatever the address has where a host goes is the app's word: only the scheme is shown.
      expect(page.details).toMatchObject({
        redirectHost: `${scheme}://`,
        redirectAppScheme: scheme,
        redirectIsLoopback: false,
      });
      const { redirectTo } = await t.server.decide({
        ticket: page.ticket,
        subject: "ana",
        approve: true,
      });
      expect(redirectTo).toStartWith(`${callback}?code=`);
      const code = new URL(redirectTo).searchParams.get("code") as string;
      const issued = await t.exchange(clientId, code, pkce.verifier, { redirect_uri: callback });
      expect(issued.response.status).toBe(200);
    }
  });
  test("the address is matched exactly, PKCE is required and an error waits for a click", async () => {
    const t = setup(allowing());
    const { body } = await t.register([APP_CALLBACK]);
    const clientId = body.client_id as string;
    const { challenge } = createPkcePair();
    for (const other of [
      `${APP_CALLBACK}/x`,
      `${APP_CALLBACK}?a=1`,
      "cursor://localhost/oauth/callback",
    ]) {
      const refused = (await t.authorizeRequest(
        t.base(clientId, challenge, { redirect_uri: other }),
        "ana",
      ))!;
      expect(refused.status).toBe(400);
      expect(refused.headers.get("content-type")).toContain("application/json");
    }
    const noPkce = (await t.authorizeRequest(
      t.base(clientId, challenge, { redirect_uri: APP_CALLBACK, code_challenge: "" }),
      "ana",
    ))!;
    const target = await offered(noPkce);
    expect(target.protocol).toBe("cursor:");
    expect(target.searchParams.get("code")).toBeNull();
  });
  test("a scheme taken out of the declaration stops counting for the apps already registered", async () => {
    const store = createMemoryOAuthStore();
    const before = setup({ store, ...allowing() });
    const { body } = await before.register([APP_CALLBACK]);
    const after = setup({ store });
    const response = (await after.authorizeRequest(
      after.base(body.client_id as string, createPkcePair().challenge, {
        redirect_uri: APP_CALLBACK,
      }),
      "ana",
    ))!;
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });
  test("a document never brings one", async () => {
    const document = { client_id: DOCUMENT_URL, redirect_uris: [APP_CALLBACK] };
    const t = setup({
      clientRegistration: {
        ...allowing().clientRegistration,
        metadata: {
          fetch: (async () => Response.json(document)) as unknown as typeof fetch,
          resolveHost: async () => ["93.184.216.34"],
        },
      },
    });
    const response = (await t.authorizeRequest(
      t.base(DOCUMENT_URL, createPkcePair().challenge, { redirect_uri: APP_CALLBACK }),
      "ana",
    ))!;
    expect(response.status).toBe(400);
    expect(((await response.json()) as { error: string }).error).toBe("invalid_client");
  });
  test("dangerous addresses stay refused, and cannot be named", async () => {
    const t = setup(allowing());
    for (const address of [
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "http://assistant.example/callback",
      "intent://x#Intent;end",
      "vbscript:x",
      "blob:https://assistant.example/x",
      "cursor://user:secret@x/cb",
      "cursor://x/cb#fragment",
      "cursor://x/c b",
      "cursor://x/cb\n",
      "vscode://x/cb",
    ]) {
      const { response } = await t.register([address]);
      expect([address, response.status]).toEqual([address, 400]);
    }
    for (const scheme of [
      "javascript",
      "data",
      "file",
      "http",
      "https",
      "intent",
      "Cursor",
      "cursor://",
      "c",
      "",
    ])
      expect(() => setup(allowing([scheme]))).toThrow(AuthDeclarationError);
  });
});
