<div align="center">

# 🔑 @tropicalhub/kit-auth

**Declarative login and sessions for Bun. E-mailed codes, argon2id passwords, revocable sessions and request limits, without giving up your users table.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-auth?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-auth)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-auth?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-auth)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-auth)

</div>

---

## ✨ Why

- 🧩 **Only the mechanics.** Users, roles and registration stay yours; the invitation token (hashed, expiring, spent once) is a small optional piece of its own. You declare how to look an account up; the kit does the dangerous parts.
- 🔒 **The races are decided in the store.** Attempt caps, single use, request quotas and "sign out everywhere" hold when requests arrive together, on one process or several.
- 🕵️ **No account enumeration.** Same answer and same work for an address with an account and one without.
- 🚧 **Limits a stranger cannot turn against you.** Per address, network and IPv6 allocation. A browser that signed in before keeps its own room, so a crowd of strangers cannot shut its owner out.
- 🧪 **Proven by a suite you can run.** `runAuthConformance` checks the rules against memory, Postgres or your own store.
- 🏢 **Single sign-on when a company asks for it.** SAML 2.0 with Microsoft Entra ID, Google Workspace, Okta or ADFS, as an optional piece. Each answer counts once, only in the browser that started it.
- 📦 **No dependency.** Bun, `Bun.password` and your database. Only `/saml` asks for two packages of its own.

## ⚡ Performance

Every signed-in request pays `authenticate`: one session read and your account lookup (the in-memory fake here).

| Measure                                | Value                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `authenticate`, memory store, p50      | <!-- bench:auth.memory.authenticate.p50Micros -->1.2 µs                                                                  |
| `authenticate`, Postgres 17, p50 / p99 | <!-- bench:auth.postgres.authenticate.p50Micros -->103 µs / <!-- bench:auth.postgres.authenticate.p99Micros -->211 µs    |
| Code request, Postgres 17, p50         | <!-- bench:auth.postgres.requestCode.p50Micros /1000 -->5.1 ms                                                           |
| Size, core / `/http` (gzip)            | <!-- bench:size.sizes.kit-auth.gzipBytes /1000 -->8.7 KB / <!-- bench:size.sizes.kit-auth/http.gzipBytes /1000 -->3.1 KB |
| Size, browser `/client` (gzip)         | <!-- bench:size.sizes.kit-auth/client.gzipBytes /1000 -->2.5 KB                                                          |

One request at a time on a desktop computer. A code request commits three transactions (two request counts, one of them for the hourly mail ceiling, then the code), so its time is mostly database commits and round trips. It got slower with the security fixes, which added one of those transactions; `authenticate` did not change beyond run-to-run noise. Run it on your machine with `bun run bench:auth`.

## 📦 Install

```sh
bun add @tropicalhub/kit-auth
```

Apply [`sql/auth.sql`](./sql/auth.sql) to your database (it is idempotent) and add an integer `epoch` column, default 0, to your accounts table.

## 🚀 Quick start

```ts
import { defineAuth } from "@tropicalhub/kit-auth";
import { createAuthRoutes } from "@tropicalhub/kit-auth/http";
import { createPostgresAuthStore } from "@tropicalhub/kit-auth/postgres";

const auth = defineAuth({
  secret: Bun.env.AUTH_SECRET!, // `openssl rand -base64 32`
  store: createPostgresAuthStore(new Bun.SQL(Bun.env.DATABASE_URL!)),
  accounts: {
    findByEmail: (email) => users.byEmail(email), // { id, email, active, epoch } or null
    findById: (id) => users.byId(id),
    bumpEpoch: (id) => users.bumpEpoch(id),
  },
  methods: {
    code: true,
    password: {
      storage: {
        findByEmail: (email) => users.passwordHash(email),
        save: (accountId, hash) => users.savePasswordHash(accountId, hash),
      },
    },
  },
  // Runs after the answer: queue the message, use codeId as the idempotency key.
  deliverCode: ({ email, code, codeId, validForMinutes }) =>
    queue.send("login-code", { email, code, validForMinutes }, codeId),
});

const http = createAuthRoutes(auth, {
  origins: ["https://app.example.com"],
  clientIp: { trustedProxyHops: 1 }, // 0 when Bun is reached directly
});

Bun.serve({
  routes: {
    ...http.routes,
    "/api/orders": {
      POST: async (request) => {
        if (!http.isAllowedOrigin(request)) return new Response(null, { status: 403 });
        const session = await http.authenticate(request);
        if (!session) return new Response(null, { status: 401 });
        return Response.json({ owner: session.account.id });
      },
    },
  },
  fetch: () => new Response("not found", { status: 404 }),
});
```

[`examples/login.ts`](../../examples/login.ts) wires `deliverCode` to `kit-queue` and `kit-mail`, with the code wiped from the job once it is sent.

In the browser:

```tsx
import { createAuthClient } from "@tropicalhub/kit-auth/client";
import { AuthProvider, useAuth, useAuthClient } from "@tropicalhub/kit-auth/react";

const client = createAuthClient();

function SignIn() {
  const auth = useAuthClient();
  const { state, pending, error } = useAuth();
  if (state.status === "signed-in") return <p>{state.session.account.email}</p>;
  if (state.status === "code-sent")
    return <CodeForm onSubmit={(code) => auth.verifyCode({ email: state.email, code })} />;
  return (
    <EmailForm
      busy={pending !== null}
      error={error}
      onSubmit={(email) => auth.requestCode(email)}
    />
  );
}

export const App = () => (
  <AuthProvider client={client}>
    <SignIn />
  </AuthProvider>
);
```

## 🧭 Core concepts

### Accounts and the epoch

The kit never stores your users. Your directory may answer more than the kit needs (name, role): it comes back, typed, in `session.account`. `AccountRef` is `{ id, email, active, epoch }`: `email` unique and in the form `normalizeEmail` answers (trimmed, Unicode NFC, lower case), `active` false for anyone who may not sign in. An account whose address differs from the typed one in that form is treated as no account, even if your database matches it (accent-insensitive collations do). A session remembers the epoch its sign-in was checked against and counts only while the account still has it. `endAllSessions(accountId)` raises the epoch, so it also refuses a sign-in that was still in flight and voids the codes already sent. Call it when you disable an account, rather than raising the epoch yourself: it takes its turn with password changes (a reset still hashing when it runs writes nothing), and answers `rate_limited` if one holds the account for more than a few seconds.

### Sessions

A random 256-bit token in a `__Host-` cookie; the store has its hash. Seven days without use or thirty days in total end it, and an account holds twenty at once: opening another ends the least recently used. Change them with `sessions: { idleMs, absoluteMs, touchEveryMs, maxPerAccount }`. When you hold a session but not its token (a handler that already authenticated), `signOutSession(session.sessionId)` ends it; never pass it an id the visitor sent.

### Codes

Eight digits, ten minutes, five tries, one use. Stored as an HMAC under `secret`, redeemed only from the browser that asked, only for its purpose (a sign-in code never resets a password), only while the address still belongs to the account and only if its sessions were not all ended since. Delivery happens after the answer, so timing says nothing about who exists. Change the numbers with `codes: { digits, validForMs, maxAttempts }`.

### Passwords

Optional. `Bun.password` with argon2id, at least 10 characters, plus your own `check`. Unknown address, no password, inactive account and wrong password all answer `invalid_credentials` after one verification. Return `null` from `storage.findByEmail` for accounts that never chose a password. A reset or a change ends every other session, one change at a time per account. A reset also voids the other codes of the account.

A change needs the current password. A **first** password needs a fresh code (`requestPasswordReset`, then `resetPassword`): `setPassword` answers `code_required`, so a stolen session cannot give itself a way back in.

Hashing is deliberately expensive, so each process runs four at once, lets 64 wait for up to five seconds and refuses the rest with `rate_limited`. A browser that signed in before waits in a queue of its own, served first. Of the other queue, one site (IPv4 address or IPv6 /48) holds at most 4 places, and a password refused for lack of a place takes nothing from the daily budget. A flood from 16 sites or more can still fill it, which delays passwords, never codes. Change it with `methods.password.hashing: { concurrency, maxWaiting, maxPerSite, maxWaitMs }`.

### A second step of your own

Every sign-in of the engine and of the routes opens a session after one proof. An application with a second factor keeps it by writing its sign-in route over the engine:

```ts
const account = await auth.verifyPassword({ email, password, ip }); // same limits, no session
await secondFactor.challenge(account); // yours, ten per account in 15 minutes
// ...once the person passes it:
const issued = await auth.openSession(account); // refused if the account changed meanwhile
```

Pass `signInRoutes: false` to `createAuthRoutes`, which leaves out `/auth/code/verify`, `/auth/password` and `/auth/password/reset`, since each skips your step. Write your own with `http.route` (Origin check, client address, body and error answers) and answer `http.signedIn(issued)`. `resetPassword` and `verifyCode` also open a session: end it with `signOut(issued.token)` and never hand the token out, then send the person through your sign-in. `openSession` serves your own proofs too (single sign-on, an accepted invitation).

### Access code, to close a test host

`@tropicalhub/kit-auth/access-code` asks one shared code before anything else of a test host on the internet: pages, API, sign-in and WebSocket. It is a door, not a login (one code for a team says nothing about who came in), and it never belongs in production: leave the variable empty there.

```ts
import { createAccessCode } from "@tropicalhub/kit-auth/access-code";

const code = Bun.env.ACCESS_CODE; // 12 characters or more; unset in production
const access = code
  ? createAccessCode({
      code,
      secret: Bun.env.AUTH_SECRET ?? "", // 32+ random characters
      origins: ["https://orders.staging.example.com"],
      clientIp: { trustedProxyHops: 1 }, // 0 when Bun is reached directly
      open: { paths: ["/api/health"], prefixes: ["/_next/static/", "/brand/"] }, // closed unless listed
    })
  : null;

const routes = { "/api/health": new Response("ok"), "/api/orders": () => Response.json([]) };
const handle = (request: Request, server: Bun.Server<undefined>) =>
  new URL(request.url).pathname === "/realtime" && server.upgrade(request)
    ? undefined
    : new Response("your pages, the code page at /access-code included");

Bun.serve({
  // `access.routes` is `POST /auth/access-code`.
  routes: { ...access?.routes, ...(access ? access.protect(routes) : routes) },
  fetch: access ? access.protectFetch(handle) : handle, // forget this one and what no route takes stays open
  websocket: { message() {} },
});
```

- A navigation (`GET` or `HEAD` that accepts `text/html`) without the code goes to `page` (`/access-code`, yours to draw; not `/`) with a `next` of this same origin. Everything else, an upgrade included, gets `401` `access_code_required`: when your app reads it, open the page.
- The page and the code route share one origin with the application: the client sends the code with the cookies of its own origin, and a cross-origin preflight gets `401` like anything else.
- `open` is for what that page needs to be drawn and for what programs call with credentials of their own (a health check, `/mcp`, OAuth token endpoints). An open path takes every method, **and an upgrade**. The kit opens the page only to `GET` and `HEAD` and the code route only to `POST`, neither to an upgrade.
- In a Next.js application open `/_next/static/`, never `/_next/`: `/_next/image` reads any picture of the application for whoever asks, and `/_next/data/` is the data of its pages.
- A prefix ends with `/`. Bun resolves dot segments and backslashes before the path is checked, so what is checked is the result; one with `//`, or an encoded slash, backslash, dot, percent or null, is never open by a prefix. A route with a parameter or `*` is open only for a path it really takes.
- `access.protect` wraps functions (`this` included), method tables, `Response` and `Bun.file`; an `undefined` entry is skipped. A `Response` or a file is then answered by a handler: no `ETag`, no `Last-Modified`, no `304`, and a missing file is `404` instead of reaching `fetch`. An HTML import is served by Bun with nothing to ask first, so it is refused unless declared open.
- `access.protectFetch` is for `fetch` only. For any other handler you cannot wrap, `access.requirePass(request)` asks for the pass whatever `open` says, because only a wrapper knows which handler is running. Never call it in the handler that serves the code page, which would redirect to itself.
- The pass is a cookie (`__Host-`, `HttpOnly`, `SameSite=Lax`, `Secure` except on localhost) good for 7 days, signed with `secret` and a key derived from the code: a new code or secret ends every pass, and nothing is stored. Going back to an old code brings back the passes made with it that have not run out.
- Wrong codes are counted per network (IPv4 address or IPv6 `/64`: 8 in 15 minutes), per IPv6 `/48` (32 in 15 minutes) and for the whole process (100 in a minute). Whoever has to wait is told how long and nothing about the code sent meanwhile. The last count slows a crowd, and its price is that enough addresses together can keep the code from being typed for as long as they go on; a browser that already has its pass is never touched. The counts live in the memory of one process.
- A code made of one character or a short word repeated is refused. That is no measure of strength: use a random one.
- `access.isUnlocked` is the `accessGate` of the quick sign-in.

The code page is yours; the hook gives it what is being sent, the wait, the refusal and the way on:

```tsx
import { createAccessCodeClient } from "@tropicalhub/kit-auth/access-code/client";
import { useAccessCode } from "@tropicalhub/kit-auth/access-code/react";

const accessCode = createAccessCodeClient(); // { url } when `path` differs; `destination` to narrow `next`

function AccessCodePage() {
  const { status, waitSeconds, error, submit, clearError } = useAccessCode(accessCode);
  // your field: `submit(typed)`, `clearError()` when it changes, `waitSeconds` while the button waits
}
```

For tests of that page, `createFakeAccessCodeClient({ code })` from `/testing` runs the same client over a server in memory (`calls`, `opened`, `failNext`).

### Quick sign-in, to test with several accounts

`@tropicalhub/kit-auth/quick-sign-in` signs in as anybody with one click. It is a way around the login, so where it exists is an allowlist, decided at boot:

| Place                                                                                         | Quick sign-in                                                                                 |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `publicUrl` is this machine and `isDevelopment` is true                                       | on, for requests made on this machine to that address (what a tunnel or proxy marks gets 404) |
| `requestedHost` is the host of `publicUrl`, https, named as a test host, with an `accessGate` | on for requests that passed the gate, with a warning to log                                   |
| `requestedHost` is set and anything above does not fit                                        | throws `AuthDeclarationError`: the application does not start                                 |
| anything else, an unknown address included                                                    | off, and the routes do not exist                                                              |

```ts
import { createQuickSignInRoutes } from "@tropicalhub/kit-auth/quick-sign-in";

const quick = createQuickSignInRoutes(auth, http, {
  place: {
    publicUrl: Bun.env.PUBLIC_URL,
    isDevelopment: Bun.argv.includes("--dev"), // said by your launcher, never guessed
    requestedHost: Bun.env.QUICK_SIGN_IN, // e.g. orders.staging.example.com; empty in production
    accessGate: access?.isUnlocked, // whether this request already passed the access code
  },
  people: () => users.active(), // { id, name, email, ...what the screen shows }
  findAccount: (id) => users.byId(id),
  record: ({ accountId, method, ip }) => log.write("signed-in", { accountId, method, ip }),
});
if (quick.warning) console.warn(quick.warning);
Bun.serve({ routes: { ...http.routes, ...quick.routes, ...yourRoutes } });
```

- The session is the one of the normal sign-in; an account that is not `active` gets none. `record` is required, with `method: "quick"`, so that a log never says the person signed in themselves; when it fails nobody is signed in.
- A test host has one of `TEST_HOST_LABELS` as a whole piece of its name (`orders.staging.example.com`), or is written in `testHosts`, in the code. Use invented data there.
- The gate is asked at every request, because one on the pages alone leaves the routes open.
- In development, list in `localOrigins` any other address of this machine you open the pages at (a web server on its own port). A development proxy must pass on who asked (`x-forwarded-host`; in Vite, `xfwd: true`), or the request is refused.
- **A bare TCP tunnel leaves no mark** and cannot be told from you. Never open one to a process where the quick sign-in is on.
- `await quick.accepts(request, server)` guards other shortcuts of yours by the same rule. With routes of your own, use `decideQuickSignIn(place)` and `isFromThisMachine(request, server, origins)`.

The screen is yours; the hook gives it the list, the search, what is loading, the refusal and the click:

```tsx
import { createQuickSignInClient } from "@tropicalhub/kit-auth/quick-sign-in/client";
import { useQuickSignIn } from "@tropicalhub/kit-auth/quick-sign-in/react";

const quickSignIn = createQuickSignInClient({ destination: "/" }); // initialPeople when the server already read them

function EnterAs() {
  const { status, people, query, search, enter, enteringId, error } = useQuickSignIn(quickSignIn);
  if (status === "off") return null;
  // your list; `error.accountId` says whose row the refusal belongs to
}
```

### Single sign-on (SAML)

Optional, in `@tropicalhub/kit-auth/saml`. The person signs in at their company's identity provider; the kit verifies the answer and tells you the e-mail. Finding or creating the account is your rule.

```sh
bun add @node-saml/node-saml@^5.2.0 @xmldom/xmldom@^0.8.15
```

```ts
import {
  createSamlRoutes,
  defineSaml,
  readIdentityProviderMetadata,
  SamlError,
} from "@tropicalhub/kit-auth/saml";
import { createPostgresSamlStore } from "@tropicalhub/kit-auth/saml/postgres"; // table in sql/auth.sql

const saml = defineSaml({
  entityId: "https://app.example.com/auth/saml/metadata", // registered at the provider, exactly
  acsUrl: "https://app.example.com/auth/saml/acs", // likewise
  identityProvider: readIdentityProviderMetadata(metadataXml), // the file their administrator exports
  emailDomains: ["example.com"], // who this provider may answer for
  store: createPostgresSamlStore(sql),
});

const sso = createSamlRoutes(saml, {
  signIn: async ({ email }) => {
    const account = await users.byEmail(email);
    if (!account) throw new SamlError("no_account"); // or create it: your rule
    return { setCookies: http.signedIn(await auth.openSession(account)).headers.getSetCookie() };
  },
  failurePage: (code) => `/login?sso=${code}`,
  allow: (request) => limiter.take(networkOf(request)), // your limiter: both routes are open to anybody
  onError: (error) => console.warn("sso refused", error),
});

Bun.serve({ routes: { ...http.routes, ...sso.routes } }); // the button links to sso.loginPath
```

Give the provider's administrator the `entityId` and the `acsUrl`, ask for the e-mail as the Name ID, and ask back for the metadata file. `GET /auth/saml/metadata` serves yours.

An answer is accepted only if a certificate of the declared provider signed it, it replies to a request made here that is still open, the same browser brings it, it was never used, it names this application and this address, it is in time (`clockSkewMs`, two minutes) and the e-mail belongs to `emailDomains`, matched whole. Everything read comes from the signed part. The cookie that ties the two ends is `SameSite=None`, because the answer is a POST from another site.

Somebody who clicks the application's tile at the provider brings an answer nobody asked for: the routes start a sign-in here instead, which the provider completes without asking again. Refusals reach `failurePage` as a code (`request_expired`, `denied`, `invalid_response`, `email_missing`, `email_not_allowed`, `not_requested`, `too_many`, `no_account`, `unavailable`), and `onError` gets the cause.

Anybody can open the start and the ACS, and each costs a row or a signature check. Oversized answers are refused before they are checked; count the rest by network in `allow`, generously, since a whole office may share one address.

Not covered: encrypted assertions, signed requests and single logout. A provider that really demands signed requests shows its own error page when the sign-in starts: turn the demand off in the registration of your application (in Keycloak, "Client signature required"). The `WantAuthnRequestsSigned` of the metadata does not tell, because Keycloak always writes it. Signing out here does not sign out of the provider.

### OAuth: assistants that connect in a person's name

`@tropicalhub/kit-auth/oauth` is an OAuth 2.1 authorization server for the apps that agents and assistants connect to (an MCP server above all). A person who is already signed in to your application allows an assistant, with a click, to act in their name; the assistant receives short-lived tokens, and they stop working the moment the person takes the permission back or leaves. No key is copied by hand. Sessions, the consent page and what a scope means stay yours.

```ts
import { defineOAuthServer } from "@tropicalhub/kit-auth/oauth";
import { createPostgresOAuthStore } from "@tropicalhub/kit-auth/oauth/postgres"; // tables in sql/auth.sql
import { createMcpServer, resourceMetadataUrl } from "@tropicalhub/kit-mcp";

const oauth = defineOAuthServer({
  issuer: "https://app.example.com", // an origin: documents and tokens name it exactly
  resources: ["https://app.example.com/mcp"], // what the tokens open; the URL people paste into the assistant
  scopes: ["read", "write"], // yours to give meaning to
  secret: Bun.env.AUTH_SECRET!, // signs the consent request
  store: createPostgresOAuthStore(sql),
  currentSubject: async (request) => (await http.authenticate(request))?.account.id ?? null,
  redirectToSignIn: ({ returnTo }) =>
    Response.redirect(`/login?next=${encodeURIComponent(returnTo)}`),
  renderConsent: ({ ticket }) => Response.redirect(`/oauth/consent?ticket=${ticket}`), // or answer the HTML
  subjectStillActive: async (id) => (await accounts.findById(id))?.active === true,
  onGrant: (grant) => publish("connected-app", grant), // also onUse, onRevoke(grant, reason)
  trustedProxyHops: 1,
});

Bun.serve({ routes: { ...http.routes, ...oauth.routes, ...yourRoutes } });
// the MCP door: 401 points to the metadata, and a token is verified at every request
createMcpServer({
  /* ... */ resourceMetadataUrl: oauth.resourceMetadataUrl(),
  challengeScope: oauth.challengeScope,
  authenticate: async (request) => {
    const token = await oauth.verifyAccessToken(request, {
      resource: "https://app.example.com/mcp",
    });
    return token ? { principal: token.subject, claims: { scopes: token.scopes } } : null;
  },
});
```

- **Mounted:** `/.well-known/oauth-authorization-server` (RFC 8414), `/.well-known/oauth-protected-resource` and the one with each resource's path (RFC 9728), and `/oauth/authorize` (GET), `/oauth/token`, `/oauth/register` (dynamic registration) and `/oauth/revoke` (POST), all under the paths you may change with `paths`. Let the assistants' servers reach the documents and the token, registration and revocation endpoints without a session (they call them from their own servers); only `/oauth/authorize` needs the person's browser.
- **The handshake.** `/oauth/authorize` checks the app and the redirect address first (a bad one is never redirected to), then the rest of the request (see "Errors that go back to the app"), then asks `currentSubject`; with nobody signed in it answers `redirectToSignIn` with the path and query to come back to. With a person, it calls `renderConsent` with a signed `ticket` and the `details` to show (name, the host that serves the app's document, the redirect host, `redirectAppScheme` when a native app takes the answer, scopes). Your consent route calls `oauth.decide({ ticket, subject, approve, scopes })` and sends the browser to the `redirectTo` it returns. `oauth.describe({ ticket, subject })` re-reads the details for a page of yours. The ticket is valid for its person only, for 10 minutes, and can be answered once. **The consent page must not be framed:** answer it with `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY` (the kit sets them on everything `/oauth/authorize` answers, but your page and the route behind it are yours).
- **Scopes.** The person may allow fewer scopes than asked, never more. `impliedScopes: { write: ["read"] }` makes asking for one ask for the other too (an app that asks only for `write` can then connect). An app that asks for none gets `defaultScopes` (all by default). `offline_access` is accepted and ignored: a refresh token is always issued.
- **Rules the kit enforces.** PKCE with S256 only; codes live one minute, are spent once, and a second use ends the grant that the first made; tokens (`oauth_at_…` 15 minutes, `oauth_rt_…` 30 days, a grant 180 days) are stored only as hashes; a refresh token is spent at each renewal and a spent one presented again ends the whole grant; every token is for one `resource` (RFC 8707) and `verifyAccessToken` refuses it for another; `subjectStillActive` is asked at every verification, renewal and exchange, so a person who left loses their tokens at once. Redirect addresses are `https` or `http` on localhost (or a named app scheme, below), with no fragment, matched exactly (a registered localhost address matches any port, RFC 8252). Only public clients (`none`) exist.
- **Errors that go back to the app.** RFC 6749 sends errors such as a bad `scope` to the app's address, and anybody can register any address: followed automatically, that is an open redirect (RFC 9700 section 4.11.2). The kit follows it by itself only for localhost and for an app whose document you named (`allowClientIds`, `allowHosts`). Everybody else gets a `400` page with the error, the host and a link the person may click. Write your own with `renderRedirectError({ request, client, error, description, redirectTo, redirectHost, redirectAppScheme })`, escaping `description`. The answer of a person (`decide`) is a click already and goes back as before.
- **Native apps with their own scheme.** `clientRegistration.dynamic.appSchemes: ["cursor", "vscode"]` lets a registered app be sent back to `cursor://...` (RFC 8252 section 7.1). Default none; web and system schemes (`javascript`, `data`, `file`, `intent`...) cannot be named, and a metadata document cannot use any. The address is matched exactly and PKCE is required, so another program that claims the scheme gets a code it cannot exchange. For such an address `redirectHost` is `cursor://` and `redirectAppScheme` is `cursor`: tell the person the answer opens an application on their device. RFC 8252 recommends schemes with a period (a reversed domain name); a short one like `cursor` is easier to claim, which is why you name each. A `form-action` policy on your consent page has to allow them.
- **Who the app is.** `clientRegistration.metadata` (default on) reads a Client ID Metadata Document from the `client_id` URL: https, default port, the name is resolved once, by the very lookup the connection uses, so the address that was checked is the one that is connected (a resolver that changes its answer reaches nothing), and every address must be public (IPv6 is an allowlist: only 2000::/3, with IPv4 written inside IPv6 decoded and judged as IPv4); no redirect, 5 s, 32 KB, the document must name itself. Reading a document has its own limit per network (`metadataFetchesPerMinute`, 30) and a cap of documents in flight (`maxConcurrentMetadataFetches`, 8), apart from the token limit. The app is always told only `The app could not be verified.`; the reason goes to `onError`. `allowClientIds` names the exact `client_id` URLs that may identify apps (a whole host is a wide trust: `allowHosts` exists for it, and both may be given). A host that is down for a moment answers the app `temporarily_unavailable` (503), never `invalid_client`. `clientRegistration.dynamic` (default on) is RFC 7591 for older clients; it asks for nothing, and is limited per network, in total, and in how many apps nobody allowed one network may hold (`maxUnusedAppsPerNetwork`, 20): past it the network replaces its own oldest once it is an hour old, and a full table makes room the same way, so registering cannot lock others out. An app names itself: show its name next to `client.host` and `redirectHost`, never alone.
- **Limits and errors.** `limits` count per network (registration per hour, token requests, authorizations and document reads per minute). They live in the memory of one process, so a second process or a restart counts on its own: pass `rateLimiter: { hit(key, max, windowMs, at) }` over a shared store when several processes serve the endpoints. Bodies are bounded before they are read (8 KB for token, 16 KB for registration). the assistants' servers share addresses, so the defaults are generous; set `trustedProxyHops` as for `createAuthRoutes`. Errors are the JSON of RFC 6749 (`error`, `error_description`), `429` with `retry-after` when limited; `invalid_client` is a `400` (a `401` with `WWW-Authenticate` only answers a client that sent credentials in the `Authorization` header, RFC 6749 section 5.2); a failing hook reaches `onError` and never changes the answer, except `onGrant`: write your audit there, and if it throws the grant is ended before any token leaves (`503`, the app asks again). Nothing secret is ever logged or returned in an error. `onError(error, { fault })` tells whose it is: `client` for what the request named or sent (a metadata document that is wrong, a name that does not resolve, TLS, a timeout, a body that broke off), which anybody can cause; `server` for your store, hooks, limiter or the kit, which is the one to alert on. Reading a document is `client` whatever the reason, your own network being down included.
- **Grants.** `listGrants(subject)`, `revokeGrant(subject, grantId)` (only the person's own) and `revokeAllOf(subject)` (when they leave; codes not exchanged yet stop counting too). A grant carries a `version` that rises at each change, for screens that update live. `onRevoke` says why: `person`, `client`, `reuse`, `code_reuse`, `inactive` or `not_recorded` (`onGrant` threw: the grant was ended before any token left; if even that fails, `onError` gets an error that says to revoke it by hand). Run `purgeOAuth(store)` (or `oauth.purge()`) from a job once a day: it removes expired codes and tokens, answered consent requests, grants ended 30 days ago and registered apps no person ever allowed after `registeredClientDays` (7). The cap on registrations counts only those unused apps. A request whose consent ticket or way back would pass 3000 and 3800 characters is refused to the app with `invalid_request`. A limiter of your own that rejects or answers something that is not a number refuses the request (and is reported).
- **Declare the next one.** A second application declares the same: its own `issuer`, `resources`, `scopes`, the five hooks and a store; nothing else changes.
- **Test.** `createMemoryOAuthStore` for tests; `createPkcePair` and `runOAuthStoreConformance` come from `/oauth/testing`, and a store of your own must pass the conformance. The fakes never go to a deployed environment: pass `metadata.allowPrivateHosts` only in tests.
- Not covered: confidential clients and client secrets, the implicit and password grants, token introspection, JWT access tokens and a CORS answer for browser-only clients.

### Request limits

| Counted per 15 minutes                                 | Code requests | Password tries |
| ------------------------------------------------------ | ------------- | -------------- |
| Address from one network                               | 5             | 10             |
| Network (IPv4 address or IPv6 /64), any address        | 20            | 50             |
| Site (IPv6 /48), any address                           | 100           | 200            |
| Address from everybody, from a site that already asked | 15            | 20             |
| Address from everybody                                 | 50            | 100            |

Refused requests are not counted, so a wait always ends. Override with `limits.codeRequests` and `limits.passwordAttempts`. A successful sign-in stops counting that network's tries against the address, and a password reset all of them; the network and the site keep counting every one, successes included.

**Code mail has a ceiling over an hour**: one address is sent at most 5 codes in 60 minutes, both purposes (`limits.codesPerHour`), so nobody can mail an inbox more than 120 times a day, and what one burst takes is back within the hour. A browser that signed in before has as much again. One network may use all of that hour unless you give it a share with `limits.codesPerHourPerNetwork`: with 60 an hour and 10 per network, a single sender leaves the rest to everybody else.

**Failed guesses have a budget over a day**, per address. The first try of each code mailed is outside it, so a code just asked for is always compared, whatever strangers did. Every later try takes from 30 wrong codes (across codes, purposes and networks), and every wrong password from 100; one network may spend a third. A later code try the budget refuses answers `invalid_code`, like a spent code: asking for a new one is the way on. Change it with `limits.failedGuesses: { windowMs, codes, passwords }`. Boot adds the first tries the mail ceiling allows to the budget, and refuses more than 1 chance in 1,000 of guessing a code within 30 days: with the defaults that is 9,000 wrong codes against 8 digits, under 1 in 10,000. The count is twice the ceilings, for the reason below. With the default budget, 7 digits allow `codesPerHour` up to 5, 8 up to 68, 9 up to 693 and 10 up to 6,943.

Every sign-in leaves a signed proof in the browser (the `__Host-auth_known` cookie, 180 days, kept past sign-out, holding no address). A request that carries it, or comes from a signed-in session, is measured against twice the ceilings per address, which strangers cannot fill. It skips nothing else: the network limits still apply. It also outlives `endAllSessions`, so whoever once held a session keeps that extra room for 180 days: up to twice the codes, wrong codes and wrong passwords of a stranger, which is why boot counts twice.

**What is left.** Of the 5 codes an hour, the last is kept for a site (IPv4 address or IPv6 /48) that has not asked for that address in the last 24 hours, so against one or two places that keep asking, a new browser still gets a first code. From then on its site has asked too, and competes for the other places: with one address asking every 90 seconds, somebody trying once an hour got only 2 to 6 codes a day, and 6 to 13 with three retries each hour. Two places asking all day plus, every hour, one more that had not asked (about 26 addresses a day) keep a new browser from getting any. A larger crowd can also spend the password budget, which stays spent for up to a day after they stop (`failedGuesses.windowMs`), unless a reset by code or `forgetLimits` ends it sooner. A browser that signed in before is not affected. An operator can call `auth.forgetLimits(email)`, which frees the address until the requests come back.

### The visitor's address

`clientIp: { trustedProxyHops }` is required. With 0 the `x-forwarded-for` header is ignored; with N the entry N places from the right is used. Too high a number lets visitors choose their own address; too low puts everybody in the proxy's limit.

### Routes and errors

`GET /auth/methods`, `GET /auth/session`, and `POST` on `/auth/code`, `/auth/code/verify`, `/auth/password`, `/auth/password/set`, `/auth/password/reset/code`, `/auth/password/reset`, `/auth/sign-out`, `/auth/sign-out-all`. Routes of a method that is off do not exist.

Every `POST` needs an `Origin` from `origins`, and when the browser sends `Sec-Fetch-Site` as `cross-site` or `none` it is refused (OWASP: Fetch Metadata first, Origin as the fallback). `same-site` and `same-origin` go on to the exact `Origin` list, which is what keeps sibling hosts (test and production) apart and lets an API on another origin of your own site work; a client that does not send the header is judged by the `Origin` alone. The OAuth endpoints (`token`, `register`, `revoke`) and `/mcp` take no cookie and so do not go through this check. Errors answer `{ error: { code, message, field?, retryAfterSeconds? } }`, never a technical message: unexpected failures are `unavailable` and reach your `onError`.

### Without the adapter

`defineAuth` returns plain async functions (`requestCode`, `verifyCode`, `signInWithPassword`, `verifyPassword`, `openSession`, `setPassword`, `requestPasswordReset`, `resetPassword`, `authenticate`, `signOut`, `signOutSession`, `endAllSessions`, `forgetLimits`) that throw `AuthError`. Use them behind any transport, and keep each issued `knownBrowser.token` in the client to send back as `knownBrowser`.

### A new document whenever the person changes

What a page keeps in memory (screens, caches, requests under way) belongs to whoever was signed in when it opened. Navigating inside the same document after another person signs in mixes the two, and can leave the second one on a screen that never finishes loading. From `/client`:

- `openFreshOnPersonChange(client, { signedIn: "/", signedOut: "/login", sessionEnded: "/login?ended" })`, once per document, opens a new one when `client` learns of another person: any way of signing in, signing out, or a session that ended. Call `client.load()` when the page comes back into view, or when a request of yours answers 401, to notice another tab or an ended session.
- Without the kit's client, call `openFreshDocument(path)` instead of the router at each of those moments. It follows only addresses of the same origin, so a `next` from the address bar is safe to pass.
- `isLeavingDocument()` is true from then on. A request of the old page may still answer 401: check it before sending the person to "your session ended".

The quick sign-in already does it.

## 🧪 Testing and fakes

```ts
import {
  createFakeDelivery,
  createFakeHasher,
  createMemoryAccounts,
  createMemoryAuthStore,
} from "@tropicalhub/kit-auth";
import { createFakeAuthClient } from "@tropicalhub/kit-auth/client";
import { runAuthConformance } from "@tropicalhub/kit-auth/testing";

const delivery = createFakeDelivery(); // delivery.codeFor("a@example.com")
const client = createFakeAuthClient(); // client.calls, client.failNext("rate_limited")

runAuthConformance("my store", async () => ({ store: createMyStore() }));
```

For single sign-on, `createFakeIdentityProvider({ acsUrl, audience })` from `/saml/testing` is a provider in memory: `config` goes to `defineSaml`, and `answer({ nameId, signInUrl })` is what the browser would post. It can also break each rule on purpose.

The fakes are for tests only: `defineAuth` takes the fake hasher and the fake delivery only with `allowFakes: true`, and never when `NODE_ENV` is `production`. `createFakeAuthClient({ hasPassword: false })` answers `code_required` as the server does.

## 🧩 Entry points

| Import                                       | What is inside                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `@tropicalhub/kit-auth`                      | `defineAuth`, errors, defaults, memory store and fakes, types                          |
| `@tropicalhub/kit-auth/postgres`             | `createPostgresAuthStore`                                                              |
| `@tropicalhub/kit-auth/http`                 | `createAuthRoutes` for `Bun.serve`                                                     |
| `@tropicalhub/kit-auth/client`               | `createAuthClient`, `createFakeAuthClient`, `openFreshOnPersonChange` (no server code) |
| `@tropicalhub/kit-auth/react`                | `AuthProvider`, `useAuth`, `useAuthClient`                                             |
| `@tropicalhub/kit-auth/testing`              | `runAuthConformance`, `createFakeAccessCodeClient` (needs `bun:test`)                  |
| `@tropicalhub/kit-auth/access-code`          | `createAccessCode`, for a test host behind a shared code                               |
| `@tropicalhub/kit-auth/access-code/client`   | `createAccessCodeClient`, `safeReturnPath` (no server code)                            |
| `@tropicalhub/kit-auth/access-code/react`    | `useAccessCode`                                                                        |
| `@tropicalhub/kit-auth/quick-sign-in`        | `createQuickSignInRoutes`, `decideQuickSignIn`, `isFromThisMachine`                    |
| `@tropicalhub/kit-auth/quick-sign-in/client` | `createQuickSignInClient` (no server code)                                             |
| `@tropicalhub/kit-auth/quick-sign-in/react`  | `useQuickSignIn`                                                                       |
| `@tropicalhub/kit-auth/saml`                 | `defineSaml`, `createSamlRoutes`, `readIdentityProviderMetadata`, memory store         |
| `@tropicalhub/kit-auth/saml/postgres`        | `createPostgresSamlStore`                                                              |
| `@tropicalhub/kit-auth/saml/testing`         | `createFakeIdentityProvider`, `runSamlStoreConformance` (needs `bun:test`)             |

## 🤝 Pairs well with

- 📧 [`@tropicalhub/kit-mail`](https://www.npmjs.com/package/@tropicalhub/kit-mail) for the code e-mail, with the code wiped after sending.
- 🚦 [`@tropicalhub/kit-queue`](https://www.npmjs.com/package/@tropicalhub/kit-queue) so a failed delivery is retried.

## 🤖 For AI agents

This package ships its own agent skill, plus `llms.txt`, `llms-full.txt` and `AGENTS.md`. Install the skills of every `@tropicalhub` package found in your `node_modules`:

```sh
bunx @tropicalhub/skills install
```

The skill for this package is `tropicalhub-kit-auth`.

MIT © Tropical Hub
