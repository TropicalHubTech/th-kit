# @tropicalhub/kit-auth

Login and session mechanics declared once: one-time codes by e-mail, argon2id passwords, revocable sessions, request limits, `Bun.serve` routes, a framework-free browser client, React hooks, memory and Postgres stores and the conformance suite that proves them. Users, roles, registration, second factor and profiles stay in the application; the invitation token (`/invitations`), the access code of a test host (`/access-code`), the quick sign-in for tests (`/quick-sign-in`), SAML single sign-on (`/saml`) and the OAuth server for connected assistants (`/oauth`) are optional pieces of their own. The core has no dependency (`/saml` needs `@node-saml/node-saml` and `@xmldom/xmldom`); mail and queue are the application's choice (`deliverCode`).

## Declare

```ts
import { defineAuth } from "@tropicalhub/kit-auth";
import { createAuthRoutes } from "@tropicalhub/kit-auth/http";
import { createPostgresAuthStore } from "@tropicalhub/kit-auth/postgres";

const auth = defineAuth({
  secret: Bun.env.AUTH_SECRET!, // 32+ random characters, outside the repository
  store: createPostgresAuthStore(new Bun.SQL(Bun.env.DATABASE_URL!)), // apply sql/auth.sql first
  accounts: { findByEmail, findById, bumpEpoch }, // your users table
  methods: { code: true, password: { storage: { findByEmail: findHash, save: saveHash } } },
  deliverCode: ({ email, code, codeId, purpose, validForMinutes }) => queueMail(/* ... */),
});

const http = createAuthRoutes(auth, {
  origins: ["https://app.example.com"],
  clientIp: { trustedProxyHops: 1 }, // 0 when Bun is reached directly
});

Bun.serve({ routes: { ...http.routes, ...yourRoutes }, fetch: notFound });
```

A wrong declaration throws `AuthDeclarationError` at boot, and the message says what to change.

### What the application provides

- The directory may answer more than the kit reads (name, role): `defineAuth` infers it and `authenticate` and the sign-ins give it back typed, so no second lookup and no cast.
- `AccountRef` is `{ id, email, active, epoch }`. `email` is unique and stored as `normalizeEmail` answers it (trimmed, Unicode NFC, lower case); `findByEmail` receives that form, and an account whose address differs from it is treated as no account. `epoch` is an integer column that starts at 0; `bumpEpoch` raises it by one and is committed when it resolves.
- `PasswordStorage.findByEmail` returns the stored hash or `null`. Return `null` for every "no usable password" marker (an invited account that never chose one), or the person can never set the first one.
- `deliverCode` runs after the answer. Queue the message there, use `codeId` as the idempotency key and never log the code.
- Call `auth.endAllSessions(accountId)` when you disable an account, so that enabling it again does not revive old sessions. Do not raise the epoch yourself for that: `endAllSessions` voids the pending codes, takes its turn with password changes (and answers `rate_limited` when one holds the account for over ten seconds).

## Rules the kit enforces

- **Sessions.** A random 256-bit token, stored only as a hash. Sliding expiry (7 days) capped by an absolute one (30 days). Twenty live per account; opening another ends the least recently used. `signOut` ends one by its token, `signOutSession` by the id `authenticate` answered (never one a visitor sent). `endAllSessions` raises the account epoch first: a session counts only while the epoch its sign-in was checked against holds, so a sign-in still in flight cannot survive it.
- **Codes.** 8 digits, 10 minutes, 5 tries, one use, stored as an HMAC under `secret`. Attempt cap and single use are atomic in the store. Redeemed only from the browser that asked, only for its purpose, only while the address is still the account's, and not after its sessions were all ended or its password reset. Asking is the same work and the same answer with or without an account.
- **Passwords.** `Bun.password` with argon2id. Unknown address, no password, inactive account and wrong password answer the same after one verification. A reset or a change saves the new hash, ends every other session and opens one for this browser, one at a time per account. A change needs the current password; a first password needs a reset code (`code_required`). Hashing runs four at once per process with a bounded queue, known browsers first, at most 4 waiting places per site of strangers; a full queue takes nothing from the daily guess budget.
- **Limits.** Counted per address and network, per network (IPv4 address or IPv6 /64), per IPv6 /48, and per address from everybody. Refused requests are not counted. Past the repeats ceiling a site that had not asked is still served. Every sign-in leaves a signed proof in the browser (`knownBrowser`, 180 days): with it, or with a session, a request is measured against twice the address ceiling, which strangers cannot fill, so they cannot shut the owner out of a browser that signed in before. Password limits never block the code or the reset path. A success stops counting against the address only. One address is mailed at most 5 codes an hour (`limits.codesPerHour`, twice that for a known browser), of which one network may take `limits.codesPerHourPerNetwork` (default all). Failed guesses also have a budget per address over 24 hours (30 codes, 100 passwords, one network a third of it). The first try of each mailed code is outside it; a later try it refuses answers `invalid_code`. Boot adds those first tries to the budget and refuses more than 1 chance in 1,000 of guessing a code in 30 days.
- **What the limits leave open.** Of the 5 codes an hour, the last is kept for a site that has not asked for the address in 24 hours, so against one or two places asking, a new browser gets a first code and then only a few a day (2 to 6 trying hourly against one address). Two places asking all day plus one new one every hour (about 26 addresses a day) keep a browser that never signed in from getting any. A larger crowd can also spend the password budget, which stays spent up to a day after they stop. A known browser is not affected, and its proof outlives `endAllSessions`: a former session holder keeps up to twice a stranger's room, which boot counts. `auth.forgetLimits(email)` frees the address, for an operator behind your own admin check.
- **Routes.** `__Host-` cookies (session, asking browser, known browser) with `HttpOnly`, `Secure`, `SameSite=Lax`; every POST requires an allowed `Origin`, and `Sec-Fetch-Site`, when sent as `cross-site` or `none`, is refused (OWASP: Fetch Metadata first, Origin as the fallback; `same-site` still needs the exact `Origin`); 16 KB bodies; `no-store`; an unexpected failure answers `unavailable` and reaches `onError` only.

## A second step of your own

The sign-ins of the engine and of the routes open a session after one proof. With a second factor, pass `signInRoutes: false` and write those routes with `http.route(handler)` and `http.signedIn(issued)`: `verifyPassword(input)` (same limits and answers, no session), your step, then `openSession(account)` with the account `verifyPassword` returned, which is refused if it was disabled or signed out everywhere meanwhile. After `resetPassword` or `verifyCode`, call `signOut(issued.token)` and never hand that token out. `openSession` also serves single sign-on and accepted invitations.

## Invitations

`@tropicalhub/kit-auth/invitations` keeps the part of an invitation that is the same everywhere: a 256-bit token stored only as a hash, its life (`validityMs`, 7 days), spending it for exactly one caller and retiring what a new one replaces. Who may invite, what the account carries (role, access) and the mail are yours; the invitation names the account by `accountId`.

```ts
import { defineInvitations } from "@tropicalhub/kit-auth/invitations";
import { createPostgresInvitationStore } from "@tropicalhub/kit-auth/invitations/postgres"; // table in sql/auth.sql

const invitations = defineInvitations({ store: createPostgresInvitationStore(sql) });
const { token, id } = await invitations.issue({ accountId, createdBy: admin.id }); // retires the pending ones of the account
const link = `https://app.example.com/#invite=${token}`; // the token goes into the link once
const usable = await invitations.find(tokenFromVisitor); // null when unknown, spent, retired or expired
if (!usable || !(await invitations.spend(usable.id))) refuse(); // exactly one caller wins
// activate the account, then auth.openSession(account)
```

Call `invitations.retire(accountId)` when you disable an account, and `invitations.purge()` from a job now and then. A store of your own passes `runInvitationConformance` from `/invitations/testing`.

## Access code, to close a test host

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

## Quick sign-in, to test with several accounts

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

## Single sign-on (SAML 2.0)

`bun add @node-saml/node-saml@^5.2.0 @xmldom/xmldom@^0.8.15`, then:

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

- Register `entityId` and `acsUrl` at the provider exactly as declared; `acsUrl` ends in `/acs`, and `/login?next=/path` and `/metadata` are mounted beside it. Ask for the e-mail as the Name ID (or declare `emailAttribute`) and for the provider's metadata file.
- `emailDomains` is required: whoever runs the provider can otherwise sign in as anybody of yours.
- The kit accepts an answer only when the declared provider signed it, for this audience and this address, in time, replying to an open request of this same browser, once. It never creates an account: `signIn` decides, and throws `new SamlError("no_account")` to refuse.
- `failurePage(code)` gets a `SamlErrorCode` or `unavailable`; `error.cause` is for the log only.
- Declare `allow` with your own limiter (by network, generous: an office shares one address). `false` answers `too_many`.
- `createMemorySamlStore` is for tests and one local process; anything published needs `createPostgresSamlStore`.
- On another transport use `saml.start({ returnTo, browserToken })` and `saml.finish({ samlResponse, browserToken })`, and keep `browserToken` in a `SameSite=None; Secure; HttpOnly` cookie: the answer is a cross-site POST.
- Not covered: encrypted assertions, signed requests, single logout. `WantAuthnRequestsSigned` in the metadata is ignored (Keycloak always writes it); if the provider refuses the request, turn off "Client signature required" there.
- Test with `createFakeIdentityProvider({ acsUrl, audience })` from `/saml/testing`: `config` for the declaration, `answer({ nameId, signInUrl })` for what the browser posts. A store of your own passes `runSamlStoreConformance`.

## OAuth: assistants that connect in a person's name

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
- **Grants.** `listGrants(subject)`, `revokeGrant(subject, grantId)` (only the person's own) and `revokeAllOf(subject)` (when they leave). A grant carries a `version` that rises at each change, for screens that update live. `onRevoke` says why: `person`, `client`, `reuse`, `code_reuse`, `inactive` or `not_recorded` (`onGrant` threw: the grant was ended before any token left; if even that fails, `onError` gets an error that says to revoke it by hand). Run `purgeOAuth(store)` (or `oauth.purge()`) from a job once a day: it removes expired codes and tokens, answered consent requests, grants ended 30 days ago and registered apps no person ever allowed after `registeredClientDays` (7). The cap on registrations counts only those unused apps. A request whose consent ticket or way back would pass 3000 and 3800 characters is refused to the app with `invalid_request`. A limiter of your own that rejects or answers something that is not a number refuses the request (and is reported).
- **Declare the next one.** A second application declares the same: its own `issuer`, `resources`, `scopes`, the five hooks and a store; nothing else changes.
- **Test.** `createMemoryOAuthStore` for tests; `createPkcePair` and `runOAuthStoreConformance` come from `/oauth/testing`, and a store of your own must pass the conformance. The fakes never go to a deployed environment: pass `metadata.allowPrivateHosts` only in tests.
- Not covered: confidential clients and client secrets, the implicit and password grants, token introspection, JWT access tokens and a CORS answer for browser-only clients.

## Routes (mounted under `/auth`)

| Route                                  | Body                               | Answer                                         |
| -------------------------------------- | ---------------------------------- | ---------------------------------------------- |
| `GET /methods`                         |                                    | `{ code, password }`                           |
| `GET /session`                         |                                    | `{ account: { id, email }, expiresAt }` or 401 |
| `POST /code`                           | `{ email }`                        | `{ expiresInSeconds }` + browser cookie        |
| `POST /code/verify`                    | `{ email, code }`                  | session + cookie                               |
| `POST /password`                       | `{ email, password }`              | session + cookie                               |
| `POST /password/set`                   | `{ currentPassword, newPassword }` | session + cookie, or 403 `code_required`       |
| `POST /password/reset/code`            | `{ email }`                        | `{ expiresInSeconds }` + browser cookie        |
| `POST /password/reset`                 | `{ email, code, newPassword }`     | session + cookie                               |
| `POST /sign-out`, `POST /sign-out-all` | `{}`                               | `{ ok: true }`                                 |

Every answer that signs in also sets the known-browser cookie. Without the adapter, pass the client's `ip` to every call that takes one (`verifyCode` and `resetPassword` included), keep `IssuedSession.knownBrowser.token` in the client and pass it as `knownBrowser` to `requestCode`, `verifyCode`, `requestPasswordReset`, `resetPassword` and `signInWithPassword`.

Routes of a method that is off are not mounted. Errors are `{ error: { code, message, field?, retryAfterSeconds? } }` with the codes of `AUTH_ERRORS`: `invalid_request`, `invalid_email`, `invalid_code`, `invalid_credentials`, `weak_password`, `code_required`, `rate_limited`, `unauthenticated`, `origin_not_allowed`, `method_disabled`, `unavailable`. Show your own wording per code; the built-in English messages are safe defaults.

Your own routes use the same session and the same Origin rule:

```ts
if (!http.isAllowedOrigin(request)) return new Response(null, { status: 403 }); // state changes: Origin, and Sec-Fetch-Site when sent
const session = await http.authenticate(request);
```

## Client and React

```ts
import { createAuthClient } from "@tropicalhub/kit-auth/client";
import { AuthProvider, useAuth, useAuthClient } from "@tropicalhub/kit-auth/react";
```

The client keeps one state (`unknown`, `signed-out`, `code-sent`, `signed-in`), the `pending` action and the last `error`. A server that cannot be reached is an error (`network` or `unavailable`), never "signed out". `useAuth()` re-renders on each change.

On native, inject a `fetch` that keeps cookies and sends an `Origin` listed in `origins`.

## A new document whenever the person changes

What a page keeps in memory (screens, caches, requests under way) belongs to whoever was signed in when it opened. Navigating inside the same document after another person signs in mixes the two, and can leave the second one on a screen that never finishes loading. From `/client`:

- `openFreshOnPersonChange(client, { signedIn: "/", signedOut: "/login", sessionEnded: "/login?ended" })`, once per document, opens a new one when `client` learns of another person: any way of signing in, signing out, or a session that ended. Call `client.load()` when the page comes back into view, or when a request of yours answers 401, to notice another tab or an ended session.
- Without the kit's client, call `openFreshDocument(path)` instead of the router at each of those moments. It follows only addresses of the same origin, so a `next` from the address bar is safe to pass.
- `isLeavingDocument()` is true from then on. A request of the old page may still answer 401: check it before sending the person to "your session ended".

The quick sign-in already does it.

## Test

```ts
import {
  createFakeDelivery,
  createMemoryAccounts,
  createMemoryAuthStore,
} from "@tropicalhub/kit-auth";
import { createFakeAuthClient } from "@tropicalhub/kit-auth/client";
import { runAuthConformance } from "@tropicalhub/kit-auth/testing";

runAuthConformance("my store", async () => ({ store: createMyStore() }));
```

The fakes never go to a deployed environment: `defineAuth` takes the fake hasher and delivery only with `allowFakes: true`, and never when `NODE_ENV` is `production`. A store of your own is only done when the whole suite passes against it.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-auth`

- `interface AccountDirectory<Account extends AccountRef`: The application's accounts.
- `interface AccountRef`: What signing in needs to know about an account.
- `interface AccountView`
- `const argon2idHasher: PasswordHasher`
- `type AttemptAction`
- `interface AttemptCounts`: Requests already accepted inside the window, as a store counts them.
- `interface AttemptKeys`: What a limit counts for one request.
- `interface AttemptQuota`: What bounds a new request, counting the accepted ones made since `since`.
- `interface Auth<Account extends AccountRef`
- `const AUTH_ERRORS: Record<AuthErrorCode,`: HTTP status and default (English) message of each code.
- `interface AuthDeclaration<Account extends AccountRef`
- `class AuthDeclarationError extends Error`: A wrong declaration, found at boot.
- `class AuthError extends Error`: A rule of signing in that was not met.
- `type AuthErrorCode`: Why a request was refused.
- `type AuthField`: The field of the form the refusal belongs to, when there is one.
- `interface AuthLimits`
- `interface AuthSession<Account extends AccountRef`
- `interface AuthStore`: Persistence of codes, request counters and sessions.
- `function clientAddress(input:`: The visitor's address.
- `interface CodeDelivery`: One code to hand to the person.
- `interface CodePolicy`
- `type CodePurpose`: What a one-time code unlocks.
- `interface CodeRecord`
- `interface CodeRedemption`
- `interface CodeRequest`
- `interface CodeRequested`
- `function createFakeDelivery(): FakeDelivery`
- `function createFakeHasher(): FakeHasher`: A fast, deterministic stand-in for argon2 in tests.
- `function createMemoryAccounts(): MemoryAccounts`: A fake account directory and password storage, for tests and local development.
- `function createMemoryAuthStore(): AuthStore`
- `const DEFAULT_CODE_POLICY: CodePolicy`
- `const DEFAULT_HASHING_POLICY: GatePolicy`
- `const DEFAULT_LIMITS: AuthLimits`
- `const DEFAULT_MIN_PASSWORD_LENGTH`
- `const DEFAULT_SESSION_POLICY: SessionPolicy`
- `function defineAuth<Account extends AccountRef`: Declares how people sign in.
- `interface ErrorView`
- `interface FakeDelivery`
- `interface FakeHasher extends PasswordHasher`
- `interface GatePolicy`
- `interface GuessBudget`: Wrong codes and wrong passwords one address takes over a long window, across every code asked and every network.
- `interface IssuedSession<Account extends AccountRef`
- `const isWithinQuota`: Whether one more request fits: the one decision every store shares.
- `interface KnownBrowser`: Signed proof that a browser signed in to an address.
- `interface MemoryAccounts`
- `interface MethodsView`
- `const normalizeEmail`: The one form an address takes here: trimmed, Unicode NFC, lower case.
- `interface PasswordChange`
- `interface PasswordHasher`
- `interface PasswordMethod`
- `interface PasswordReset extends CodeRedemption`
- `interface PasswordSignIn`
- `interface PasswordStorage`: Where the application keeps password hashes (never passwords).
- `type RequestLimit`
- `interface SessionPolicy`
- `interface SessionRecord`
- `interface SessionView`

### `@tropicalhub/kit-auth/postgres`

- `function createPostgresAuthStore(sql: SQL): AuthStore`: The auth store on Postgres.

### `@tropicalhub/kit-auth/http`

- `type AuthHandler`
- `interface AuthRoutes<Account extends AccountRef`
- `interface AuthRoutesOptions`
- `function createAuthRoutes<Account extends AccountRef`
- `interface PeerSource`: What a handler needs from the Bun server: the address of the connection.
- `interface Visit`: What `route` hands to your own handler.

### `@tropicalhub/kit-auth/client`

- `type AuthAction`
- `interface AuthClient`
- `interface AuthClientOptions`
- `type AuthResult`
- `interface AuthSnapshot`
- `type AuthState`
- `interface ClientError`
- `function createAuthClient(options: AuthClientOptions`
- `function createFakeAuthClient(options: FakeAuthOptions`
- `interface FakeAuthClient extends AuthClient`
- `interface FakeAuthOptions`
- `type FetchLike`
- `const isLeavingDocument`: Whether a new document is already on its way.
- `function openFreshDocument(path: string): void`: Opens `path` as a new document, in place of the current one.
- `function openFreshOnPersonChange(`: Opens a new document whenever the person of `client` changes, whatever changed it: any way of signing in, signing out or a session that ended.
- `interface PersonChangeOptions`

### `@tropicalhub/kit-auth/react`

- `function AuthProvider(props:`: Makes the client available and asks the server once who is signed in.
- `function useAuth(): AuthSnapshot`: The current state, pending action and latest refusal; the actions are on `useAuthClient()`.
- `function useAuthClient(): AuthClient`

### `@tropicalhub/kit-auth/invitations`

- `function createMemoryInvitationStore(): InvitationStore`: The in-memory store: tests and local development.
- `function defineInvitations(declaration: InvitationsDeclaration): Invitations`: Declares how invitations live.
- `interface InvitationRecord`
- `interface Invitations`
- `interface InvitationsDeclaration`
- `interface InvitationStore`: Persistence of invitations.
- `interface IssuedInvitation`
- `interface UsableInvitation`: An invitation that can still be spent.

### `@tropicalhub/kit-auth/invitations/postgres`

- `function createPostgresInvitationStore(sql: SQL): InvitationStore`: The invitation store on Postgres.

### `@tropicalhub/kit-auth/invitations/testing`

- `interface InvitationConformanceSetup`
- `function runInvitationConformance(`: Declares the rules of the invitations against `setup`, in the file of the test that calls it.

### `@tropicalhub/kit-auth/quick-sign-in`

- `function createQuickSignInRoutes<`: `GET` lists who may be chosen and `POST { accountId }` opens the same session the normal sign-in does.
- `function decideQuickSignIn(place: QuickSignInPlace): QuickSignInDecision`: Where the quick sign-in exists.
- `function isFromThisMachine(`: Whether a request was made on this very machine, to one of `origins`.
- `interface QuickSignInDecision`
- `interface QuickSignInEntry`: One entry made this way, for your log: never to be read as the person having signed in.
- `type QuickSignInHandler`
- `type QuickSignInMode`
- `interface QuickSignInOptions<`
- `interface QuickSignInPerson`: Somebody who may be chosen.
- `interface QuickSignInPlace`
- `interface QuickSignInRoutes extends QuickSignInDecision`
- `const TEST_HOST_LABELS: readonly string[]`: Names that say "this is not the real thing".

### `@tropicalhub/kit-auth/quick-sign-in/client`

- `function createQuickSignInClient<Person extends QuickSignInPerson`
- `interface QuickSignInClient<Person extends QuickSignInPerson`
- `interface QuickSignInClientOptions<Person extends QuickSignInPerson`
- `interface QuickSignInPerson`: Somebody who may be chosen.
- `interface QuickSignInSnapshot<Person extends QuickSignInPerson`

### `@tropicalhub/kit-auth/quick-sign-in/react`

- `interface QuickSignIn<`
- `function useQuickSignIn<Person extends QuickSignInPerson>(`: Who may be chosen, the search, what is loading, what went wrong and entering.

### `@tropicalhub/kit-auth/access-code`

- `const ACCESS_CODE_ERRORS: Record<AccessCodeErrorCode,`: HTTP status and default (English) message of each code.
- `const ACCESS_CODE_PAGE`: The page of the application that asks for the code, unless the server declared another `page`.
- `const ACCESS_CODE_PATH`: Where the code is sent, unless the server declared another `path`.
- `const ACCESS_CODE_VALID_DAYS`: How long a browser stays past the code before it is asked again.
- `interface AccessCode`
- `interface AccessCodeError`
- `interface AccessCodeErrorBody`
- `type AccessCodeErrorCode`: Why a request was refused.
- `interface AccessCodeOptions`
- `function createAccessCode(options: AccessCodeOptions): AccessCode`: Declares the access code.
- `const MAX_WRONG_ACCESS_CODES`: Wrong codes one network (IPv4 address or IPv6 `/64`) may type inside the window before it has to wait.
- `const MAX_WRONG_ACCESS_CODES_PER_HOST`: The same for the whole process, inside its own short window.
- `const MAX_WRONG_ACCESS_CODES_PER_SITE`: The same for an IPv6 `/48`, which one customer may hold whole.
- `function safeReturnPath(`: Where to go after the code: `value` when it is a path of this same origin, `/` for anything else (another host, `//host`, a backslash, dot segments that end up as one of these, the code page itself).
- `const WRONG_ACCESS_CODE_HOST_WINDOW_MS`
- `const WRONG_ACCESS_CODE_WINDOW_MS`

### `@tropicalhub/kit-auth/access-code/client`

- `const ACCESS_CODE_ERRORS: Record<AccessCodeErrorCode,`: HTTP status and default (English) message of each code.
- `const ACCESS_CODE_PAGE`: The page of the application that asks for the code, unless the server declared another `page`.
- `const ACCESS_CODE_PATH`: Where the code is sent, unless the server declared another `path`.
- `interface AccessCodeClient`
- `interface AccessCodeClientOptions`
- `interface AccessCodeError`
- `type AccessCodeErrorCode`: Why a request was refused.
- `interface AccessCodeSnapshot`
- `function createAccessCodeClient(options: AccessCodeClientOptions`
- `function safeReturnPath(`: Where to go after the code: `value` when it is a path of this same origin, `/` for anything else (another host, `//host`, a backslash, dot segments that end up as one of these, the code page itself).

### `@tropicalhub/kit-auth/access-code/react`

- `interface AccessCodeForm extends AccessCodeSnapshot`
- `function useAccessCode(client: AccessCodeClient): AccessCodeForm`: What is being sent, the wait, what went wrong and sending.

### `@tropicalhub/kit-auth/saml`

- `function createMemorySamlStore(): SamlRequestStore`: The in-memory store: tests and local development.
- `function createSamlRoutes(saml: Saml, options: SamlRoutesOptions): SamlRoutes`: The routes of one identity provider, mounted beside `saml.acsUrl`.
- `function defineSaml(declaration: SamlDeclaration): Saml`: Declares single sign-on with one identity provider.
- `function readIdentityProviderMetadata(xml: string): SamlIdentityProvider`: Reads the metadata XML the identity provider exports.
- `interface Saml`
- `interface SamlDeclaration`
- `class SamlError extends Error`: A sign-in that was refused.
- `type SamlErrorCode`: Why a sign-in was refused.
- `interface SamlIdentity`: Who the provider says the person is, already verified.
- `interface SamlIdentityProvider`: The identity provider (Microsoft Entra ID, Google Workspace, Okta, ADFS) whose answers are trusted.
- `interface SamlRequestRecord`
- `interface SamlRequestStore`: Persistence of sign-ins under way.
- `interface SamlRoutes`
- `interface SamlRoutesOptions`
- `interface SamlStart`

### `@tropicalhub/kit-auth/saml/postgres`

- `function createPostgresSamlStore(sql: SQL): SamlRequestStore`: The store of sign-ins under way on Postgres.

### `@tropicalhub/kit-auth/saml/testing`

- `function createFakeIdentityProvider(options:`: An identity provider for tests and local development.
- `interface FakeIdentityProvider`
- `interface FakeSamlAnswer`
- `function runSamlStoreConformance(`: Declares the rules of the store against `setup`, in the file of the test that calls it.
- `interface SamlStoreConformanceSetup`

### `@tropicalhub/kit-auth/oauth`

- `interface ConsentDetails`: What the consent screen shows about the request.
- `function createMemoryOAuthStore(): OAuthStore`: The in-memory store: tests and local development.
- `function createMemoryRateLimiter(): OAuthRateLimiter`: Fixed windows by key, in memory: a restart gives a fresh start, which nobody outside can cause.
- `function defineOAuthServer(declaration: OAuthDeclaration): OAuthServer`: Declares the authorization server of an application.
- `interface MetadataFetching`
- `interface OAuthClientRecord`
- `interface OAuthClientRegistration`
- `interface OAuthCodeRecord`
- `interface OAuthDeclaration`
- `class OAuthError extends Error`
- `type OAuthErrorCode`: A refusal of the protocol: `code` is the RFC 6749 name, `description` says what to change.
- `type OAuthFault`: Who made what `onError` is told: `client` is the request itself, `server` is something of yours (or of the kit) that failed.
- `interface OAuthGrant`: A grant as the application sees it: the permission, the app it names and when it was used.
- `interface OAuthGrantRecord`: A person's permission to one app: what lets its tokens exist, and what they take back when it ends.
- `type OAuthHandler`
- `interface OAuthLifetimes`
- `interface OAuthLimits`
- `interface OAuthRateLimiter`: Where the limits count.
- `type OAuthRevocation`
- `type OAuthRotation`
- `interface OAuthServer`
- `interface OAuthStore`: Persistence of the OAuth server.
- `interface OAuthTokenRecord`
- `async function purgeOAuth(`: Removes what stopped counting: codes, tokens, answered consent requests and grants that ended 30 days ago, and registered apps no person ever allowed after `registeredClientDays` (default 7).
- `interface RedirectErrorDetails`: An error the protocol says to take to the app, whose address nobody vouched for: the person is told, and goes there only if they choose to (RFC 9700 section 4.11.2).
- `interface VerifiedToken`

### `@tropicalhub/kit-auth/oauth/postgres`

- `function createPostgresOAuthStore(sql: SQL): OAuthStore`: The OAuth store on Postgres.

### `@tropicalhub/kit-auth/oauth/testing`

- `function createPkcePair():`: A PKCE pair the way an app makes it: the verifier stays with the app, the S256 challenge goes in the request.
- `interface OAuthStoreConformanceSetup`
- `function runOAuthStoreConformance(`: Declares the rules of the OAuth store against `setup`, in the file of the test that calls it.

### `@tropicalhub/kit-auth/testing`

- `interface AuthConformanceSetup`
- `function createFakeAccessCodeClient(options:`
- `interface FakeAccessCodeClient extends AccessCodeClient`
- `function runAuthConformance(name: string, setup: AuthConformanceSetup, skip`

<!-- exports:end -->
