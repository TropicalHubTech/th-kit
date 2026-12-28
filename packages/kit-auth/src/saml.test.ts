import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { AuthDeclarationError } from "./errors.ts";
import {
  createMemorySamlStore,
  createSamlRoutes,
  defineSaml,
  readIdentityProviderMetadata,
  SamlError,
  type SamlDeclaration,
} from "./saml.ts";
import {
  createFakeIdentityProvider,
  runSamlStoreConformance,
  type FakeSamlAnswer,
} from "./saml-testing.ts";

const ACS = "https://app.example.com/auth/saml/acs";
const ENTITY = "https://app.example.com/auth/saml/metadata";
const MINUTE = 60_000;
const provider = createFakeIdentityProvider({ acsUrl: ACS, audience: ENTITY });

const declare = (changes: Partial<SamlDeclaration> = {}) =>
  defineSaml({
    entityId: ENTITY,
    acsUrl: ACS,
    identityProvider: provider.config,
    emailDomains: ["example.com"],
    store: createMemorySamlStore(),
    ...changes,
  });

/** One whole sign-in: start, the provider answers, finish. Answers the identity or the code of the refusal. */
async function signIn(
  answer: Partial<FakeSamlAnswer> = {},
  saml = declare(),
  source = provider,
): Promise<{ email?: string; code?: string; returnTo?: string }> {
  const { url, browserToken } = await saml.start({ returnTo: "/tickets/7" });
  const samlResponse = source.answer({ nameId: "Rita@Example.com", signInUrl: url, ...answer });
  return finish(saml, samlResponse, browserToken);
}

async function finish(
  saml: ReturnType<typeof declare>,
  samlResponse: string,
  browserToken: string | null,
) {
  try {
    return await saml.finish({ samlResponse, browserToken });
  } catch (error) {
    if (error instanceof SamlError) return { code: error.code };
    throw error;
  }
}

afterEach(() => {
  setSystemTime();
});

runSamlStoreConformance("memory", async () => ({ store: createMemorySamlStore() }));

describe("a sign-in", () => {
  test.each(["assertion", "response"] as const)(
    "names the person when the provider signs the %s",
    async (signed) => {
      const saml = declare();
      const { url, browserToken } = await saml.start({ returnTo: "/tickets/7" });
      const samlResponse = provider.answer({
        nameId: "Rita@Example.com",
        signInUrl: url,
        signed,
        attributes: { displayName: "Rita & Co", groups: ["a", "b"] },
      });
      expect(await saml.finish({ samlResponse, browserToken })).toEqual({
        email: "rita@example.com",
        nameId: "Rita@Example.com",
        attributes: { displayName: ["Rita & Co"], groups: ["a", "b"] },
        returnTo: "/tickets/7",
      });
    },
  );

  test("counts once, even when the answer arrives twice at the same time", async () => {
    const saml = declare();
    const { url, browserToken } = await saml.start({});
    const samlResponse = provider.answer({ nameId: "rita@example.com", signInUrl: url });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => finish(saml, samlResponse, browserToken)),
    );
    expect(results.filter((result) => "email" in result)).toHaveLength(1);
    expect(
      results.filter((result) => "code" in result && result.code === "request_expired"),
    ).toHaveLength(4);
    expect(await finish(saml, samlResponse, browserToken)).toEqual({ code: "request_expired" });
  });

  test("loses to another process that spent the request in between", async () => {
    const store = { ...createMemorySamlStore(), spend: async () => false };
    expect(await signIn({}, declare({ store }))).toEqual({ code: "request_expired" });
  });

  test("only counts in the browser that started it", async () => {
    const saml = declare();
    const mine = await saml.start({});
    const other = await saml.start({});
    const samlResponse = provider.answer({ nameId: "rita@example.com", signInUrl: mine.url });
    expect(await finish(saml, samlResponse, other.browserToken)).toEqual({
      code: "request_expired",
    });
    expect(await finish(saml, samlResponse, null)).toEqual({ code: "request_expired" });
    // A stranger holding the answer cannot spoil it for its owner.
    expect(await finish(saml, samlResponse, mine.browserToken)).toMatchObject({
      email: "rita@example.com",
    });
  });

  test("survives a second tab started meanwhile", async () => {
    const saml = declare();
    const first = await saml.start({ returnTo: "/one" });
    const second = await saml.start({ returnTo: "/two", browserToken: first.browserToken });
    for (const [tab, returnTo] of [
      [first, "/one"],
      [second, "/two"],
    ] as const) {
      const samlResponse = provider.answer({ nameId: "rita@example.com", signInUrl: tab.url });
      expect(await finish(saml, samlResponse, second.browserToken)).toMatchObject({ returnTo });
    }
  });

  test("is refused after the time to sign in", async () => {
    const saml = declare();
    const { url, browserToken } = await saml.start({});
    setSystemTime(new Date(Date.now() + 10 * MINUTE));
    const samlResponse = provider.answer({ nameId: "rita@example.com", signInUrl: url });
    expect(await finish(saml, samlResponse, browserToken)).toEqual({ code: "request_expired" });
  });

  test("never returns to another site", async () => {
    const saml = declare();
    for (const returnTo of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/a\n/b",
      "/.//evil.example",
      "",
    ]) {
      const { url, browserToken } = await saml.start({ returnTo });
      const samlResponse = provider.answer({ nameId: "rita@example.com", signInUrl: url });
      expect(await finish(saml, samlResponse, browserToken)).toMatchObject({ returnTo: "/" });
    }
  });
});

test("a page with any letter in its address is encoded, since it goes into a header", async () => {
  const saml = declare();
  const { url, browserToken } = await saml.start({
    returnTo: "/search/\u65e5\u672c?q=\u{1F600}#a b",
  });
  const samlResponse = provider.answer({ nameId: "rita@example.com", signInUrl: url });
  const { returnTo } = await saml.finish({ samlResponse, browserToken });
  expect(new Headers({ location: returnTo }).get("location")).toBe(returnTo);
  expect(decodeURI(returnTo)).toBe("/search/\u65e5\u672c?q=\u{1F600}#a b");
});

describe("an answer is refused when", () => {
  const stranger = createFakeIdentityProvider({ acsUrl: ACS, audience: ENTITY });
  const isRefused = async (answer: Partial<FakeSamlAnswer>, source = provider) =>
    expect(await signIn(answer, declare(), source)).toEqual({ code: "invalid_response" });

  test("nothing in it is signed", () => isRefused({ signed: "none" }));

  test("another key signed it, under the name of the provider", () => isRefused({}, stranger));

  test.each(["assertion", "response"] as const)("the signed %s was changed", (signed) =>
    isRefused({ signed, tamper: (xml) => xml.replace("Rita@", "admin@") }),
  );

  test("an unsigned assertion is wrapped around the signed one", async () => {
    const wrap = (position: "before" | "after" | "inside") => (xml: string) => {
      const assertion = /<saml:Assertion .*<\/saml:Assertion>/.exec(xml)?.[0] ?? "";
      const forged = assertion
        .replace(/<ds:Signature .*<\/ds:Signature>/, "")
        .replace("Rita@", "admin@")
        .replace(/ ID="[^"]+"/, ' ID="_forged"');
      if (position === "inside")
        return xml.replace(assertion, () =>
          forged.replace("</saml:Assertion>", () => `${assertion}</saml:Assertion>`),
        );
      return xml.replace(assertion, () =>
        position === "before" ? forged + assertion : assertion + forged,
      );
    };
    for (const position of ["before", "after", "inside"] as const)
      await isRefused({ tamper: wrap(position) });
  });

  test("it is for another application of the same provider", () =>
    isRefused({ audience: "https://other.example.com" }));

  test("it was addressed to another site", () =>
    isRefused({ recipient: "https://other.example.com/auth/saml/acs" }));

  test("no confirmation alone is for a bearer, here, now and for this request", async () => {
    const confirmation = /<saml:SubjectConfirmation .*<\/saml:SubjectConfirmation>/;
    const other = "https://other.example.com/auth/saml/acs";
    // A valid confirmation for another address stands beside one for this address that fails a single rule.
    const beside = (spoil: (own: string) => string) => (assertion: string) =>
      assertion.replace(confirmation, (own) => own.replace(ACS, other) + spoil(own));
    for (const spoil of [
      (own: string) => own.replace("cm:bearer", "cm:sender-vouches"),
      (own: string) => own.replace(/ NotOnOrAfter="[^"]+"/, ""),
      (own: string) => own.replace(/ NotOnOrAfter="[^"]+"/, ' NotOnOrAfter="2020-01-01T00:00:00Z"'),
      (own: string) => own.replace(/ InResponseTo="[^"]+"/, ' InResponseTo="_another"'),
    ])
      await isRefused({ craft: beside(spoil) });
    expect(await signIn({ craft: beside((own) => own) })).toMatchObject({
      email: "rita@example.com",
    });
  });

  test("another provider issued it", () => isRefused({ issuer: "https://other-idp.example.com" }));

  test("it is old, or from the future", async () => {
    await isRefused({ issuedAt: new Date(Date.now() - 8 * MINUTE) });
    await isRefused({ issuedAt: new Date(Date.now() + 4 * MINUTE) });
  });

  test("only its unsigned part names the request", async () => {
    const saml = declare();
    const { url, browserToken } = await saml.start({});
    const requestId = JSON.stringify(
      /ID="(_[^"]+)"/.exec(
        new TextDecoder().decode(
          Bun.inflateSync(
            Buffer.from(new URL(url).searchParams.get("SAMLRequest") ?? "", "base64"),
          ),
        ),
      )?.[1],
    );
    const samlResponse = provider.answer({
      nameId: "rita@example.com",
      inResponseTo: null,
      tamper: (xml) =>
        xml.replace("<samlp:Response ", `<samlp:Response InResponseTo=${requestId} `),
    });
    expect(await finish(saml, samlResponse, browserToken)).toEqual({ code: "invalid_response" });
  });

  test("it names the request of somebody else, which stays open for its owner", async () => {
    const saml = declare();
    const owner = await saml.start({});
    const thief = await saml.start({});
    const claim = / InResponseTo="[^"]+"/;
    let own = "";
    provider.answer({
      nameId: "thief@example.com",
      signInUrl: thief.url,
      tamper: (xml) => {
        own = claim.exec(xml)?.[0] ?? "";
        return xml;
      },
    });
    // Signed for the owner's request, inside a Response that claims the thief's.
    const samlResponse = provider.answer({
      nameId: "thief@example.com",
      signInUrl: owner.url,
      tamper: (xml) => xml.replace(claim, own),
    });
    expect(await finish(saml, samlResponse, thief.browserToken)).toHaveProperty("code");
    const real = provider.answer({ nameId: "rita@example.com", signInUrl: owner.url });
    expect(await finish(saml, real, owner.browserToken)).toMatchObject({
      email: "rita@example.com",
    });
  });

  test("it is built to keep the process busy", async () => {
    const saml = declare();
    const { url, browserToken } = await saml.start({});
    for (const flood of [
      "<ds:Transform/>".repeat(5),
      "<ds:X/>".repeat(6_000),
      " ".repeat(140_000),
    ]) {
      const samlResponse = provider.answer({
        nameId: "rita@example.com",
        signInUrl: url,
        tamper: (xml) => xml.replace("<ds:Transforms>", `<ds:Transforms>${flood}`),
      });
      await expect(saml.finish({ samlResponse, browserToken })).rejects.toHaveProperty(
        "cause",
        "no answer, or one too large to be real",
      );
    }
  });

  test("it is not an answer at all", async () => {
    const saml = declare();
    const { browserToken } = await saml.start({});
    for (const samlResponse of ["", "%%%", Buffer.from("<a/>").toString("base64"), "PHNhbWw+"])
      expect(await finish(saml, samlResponse, browserToken)).toHaveProperty("code");
  });
});

describe("who the person is", () => {
  test("a comment inside the e-mail does not cut it short", async () => {
    const result = await signIn({
      nameId: "rita@example.com.evil.example",
      tamper: (xml) => xml.replace("rita@example.com.evil", "rita@example.com<!---->.evil"),
    });
    expect(result).toEqual({ code: "email_not_allowed" });
  });

  test("the provider answers only for its own domains, matched whole", async () => {
    for (const nameId of ["boss@other.com", "a@sub.example.com", "a@notexample.com"])
      expect(await signIn({ nameId })).toEqual({ code: "email_not_allowed" });
    for (const nameId of ["rita", "a@b@example.com"])
      expect(await signIn({ nameId })).toEqual({ code: "email_missing" });
  });

  test("an attribute never stands in for a missing Name ID", async () => {
    const craft = (assertion: string) => assertion.replace(/<saml:NameID .*<\/saml:NameID>/, "");
    for (const nameID of ["boss@example.com", ["boss@example.com", "b@example.com"]])
      expect(await signIn({ craft, attributes: { nameID } })).toEqual({ code: "email_missing" });
  });

  test("a letter that only looks like another is not it", async () => {
    // U+212A (Kelvin sign) becomes an ASCII "k" in lower case.
    expect(await signIn({ nameId: "\u212Aevin@example.com" })).toEqual({ code: "email_missing" });
  });

  test("a declared attribute replaces the Name ID, and must carry one value", async () => {
    const saml = declare({ emailAttribute: "mail" });
    const nameId = "opaque-1";
    expect(await signIn({ nameId, attributes: { mail: "Rita@example.com" } }, saml)).toMatchObject({
      email: "rita@example.com",
    });
    expect(
      await signIn({ nameId, attributes: { mail: ["a@example.com", "b@example.com"] } }, saml),
    ).toEqual({ code: "email_missing" });
    expect(await signIn({ nameId: "rita@example.com" }, saml)).toEqual({ code: "email_missing" });
  });

  test("the provider may say no", async () => {
    expect(await signIn({ isDenied: true, signed: "response" })).toEqual({ code: "denied" });
  });
});

describe("the metadata of the provider", () => {
  test("reads into a declaration that signs people in", async () => {
    const identityProvider = readIdentityProviderMetadata(provider.metadata());
    expect(identityProvider).toMatchObject({
      entityId: provider.config.entityId,
      signInUrl: provider.config.signInUrl,
    });
    expect(await signIn({}, declare({ identityProvider }))).toMatchObject({
      email: "rita@example.com",
    });
  });

  test("keeps every signing certificate during a rotation, and leaves the encryption one out", () => {
    const next = createFakeIdentityProvider({ acsUrl: ACS, audience: ENTITY });
    const key = (file: string) => /<KeyDescriptor.*<\/KeyDescriptor>/.exec(file)?.[0] ?? "";
    const rotating = provider
      .metadata()
      .replace("<KeyDescriptor", () => `${key(next.metadata())}<KeyDescriptor`);
    expect(readIdentityProviderMetadata(rotating).certificates).toHaveLength(2);
    expect(
      readIdentityProviderMetadata(rotating.replace('use="signing"', 'use="encryption"'))
        .certificates,
    ).toHaveLength(1);
  });

  test("signs people in at a provider that announces signed requests without asking for them, as Keycloak does", async () => {
    const file = provider
      .metadata()
      .replace("<IDPSSODescriptor", '<IDPSSODescriptor WantAuthnRequestsSigned="true"');
    const identityProvider = readIdentityProviderMetadata(file);
    expect(await signIn({}, declare({ identityProvider }))).toMatchObject({
      email: "rita@example.com",
    });
  });

  test("a file that cannot work fails at boot and says why", () => {
    const file = provider.metadata();
    for (const [broken, reason] of [
      ["not xml", /readable/],
      [file.replace("IDPSSODescriptor", "SPSSODescriptor").replace("/IDPSSO", "/SPSSO"), /IDPSSO/],
      [file.replace("HTTP-Redirect", "HTTP-POST"), /HTTP-Redirect/],
      [file.replace('use="signing"', 'use="encryption"'), /no signing certificate/],
      [file.replace(/(<X509Certificate>)[^<]+/, "$1abc"), /cannot be read/],
      [`<!DOCTYPE a>${file}`, /DOCTYPE/],
    ] as const)
      expect(() => readIdentityProviderMetadata(broken)).toThrow(reason);
  });

  test("ours carries the entity and the address registered at the provider", () => {
    const metadata = declare().metadata();
    expect(metadata).toContain(`entityID="${ENTITY}"`);
    expect(metadata).toContain(`Location="${ACS}"`);
  });
});

test("a wrong declaration fails at boot", () => {
  for (const changes of [
    { acsUrl: "http://app.example.com/auth/saml/acs" },
    { acsUrl: "https://app.example.com/auth/saml" },
    { acsUrl: "https://app.example.com/acs" },
    { entityId: " " },
    { emailDomains: [] },
    { emailDomains: ["@example.com"] },
    { emailDomains: ["*.example.com"] },
    { requestLifeMs: 10 },
    { identityProvider: { ...provider.config, certificates: [] } },
    { identityProvider: { ...provider.config, certificates: ["abc"] } },
    { identityProvider: { ...provider.config, signInUrl: "http://idp.example.com" } },
  ])
    expect(() => declare(changes)).toThrow(AuthDeclarationError);
});

describe("the routes", () => {
  const server = { requestIP: () => null };
  const mount = (
    signInPerson = async () => ({ setCookies: ["session=1; Path=/"] }),
    allow: () => boolean = () => true,
  ) => {
    const errors: unknown[] = [];
    const { routes, loginPath } = createSamlRoutes(declare(), {
      signIn: signInPerson,
      allow,
      failurePage: (code) => `/login?sso=${code}`,
      onError: (error) => errors.push(error),
    });
    const get = (path: string, cookie = "") =>
      (routes[path.split("?")[0] as string] as { GET: Function }).GET(
        new Request(`https://app.example.com${path}`, { headers: { cookie } }),
        server,
      ) as Promise<Response>;
    const post = (samlResponse: string, cookie = "") =>
      (routes["/auth/saml/acs"] as { POST: Function }).POST(
        new Request(ACS, {
          method: "POST",
          headers: { cookie, origin: "https://idp.example.com" },
          body: new URLSearchParams({ SAMLResponse: samlResponse }),
        }),
        server,
      ) as Promise<Response>;
    return { get, post, errors, loginPath };
  };
  const open = async (app: ReturnType<typeof mount>, next = "/tickets/7") => {
    const started = await app.get(`${app.loginPath}?next=${encodeURIComponent(next)}`);
    const setCookie = started.headers.getSetCookie()[0] ?? "";
    return {
      url: started.headers.get("location") ?? "",
      setCookie,
      cookie: setCookie.split(";")[0],
    };
  };

  test("take the browser to the provider and back, signed in, at the page it wanted", async () => {
    const app = mount();
    const { url, setCookie, cookie } = await open(app);
    expect(url).toStartWith(provider.config.signInUrl);
    // Without SameSite=None the browser keeps the cookie from the provider's POST and nobody can sign in.
    expect(setCookie).toMatch(/^__Host-auth_saml=.*Path=\/; HttpOnly; Secure; SameSite=None/);
    const answer = await app.post(
      provider.answer({ nameId: "rita@example.com", signInUrl: url }),
      cookie,
    );
    expect([answer.status, answer.headers.get("location")]).toEqual([303, "/tickets/7"]);
    expect(answer.headers.getSetCookie()).toEqual(["session=1; Path=/"]);
  });

  test("rubbish posted by another site, or another tab, does not undo a sign-in", async () => {
    const app = mount();
    const first = await open(app, "/one");
    const second = await app.get("/auth/saml/login?next=/two", first.cookie);
    const rubbish = await app.post("rubbish", first.cookie);
    expect(rubbish.headers.getSetCookie()).toEqual([]);
    for (const [url, page] of [
      [first.url, "/one"],
      [second.headers.get("location") ?? "", "/two"],
    ] as const) {
      const answer = await app.post(
        provider.answer({ nameId: "rita@example.com", signInUrl: url }),
        first.cookie,
      );
      expect(answer.headers.get("location")).toBe(page);
      expect(answer.headers.getSetCookie()).toEqual(["session=1; Path=/"]);
    }
  });

  test("ask for the limit before starting and before reading an answer", async () => {
    let isOpen = true;
    const app = mount(undefined, () => isOpen);
    const { url, cookie } = await open(app);
    isOpen = false;
    const refused = [
      await app.get(app.loginPath),
      await app.post(provider.answer({ nameId: "rita@example.com", signInUrl: url }), cookie),
    ];
    for (const answer of refused) {
      expect(answer.headers.get("location")).toBe("/login?sso=too_many");
      expect(answer.headers.getSetCookie()).toEqual([]);
    }
  });

  test("refuse a failure page that would start over for ever", () => {
    expect(() =>
      createSamlRoutes(declare(), {
        signIn: async () => ({ setCookies: [] }),
        failurePage: (code) => `/auth/saml/login?sso=${code}`,
      }),
    ).toThrow(/for ever/);
  });

  test("open no session when the application refuses the person", async () => {
    const app = mount(async () => {
      throw new SamlError("no_account");
    });
    const { url, cookie } = await open(app);
    const answer = await app.post(
      provider.answer({ nameId: "rita@example.com", signInUrl: url }),
      cookie,
    );
    expect(answer.headers.get("location")).toBe("/login?sso=no_account");
    expect(answer.headers.getSetCookie()).toEqual([]);
    expect(app.errors).toHaveLength(1);
  });

  test("say nothing technical when the application fails", async () => {
    const app = mount(async () => {
      throw new Error("connection refused at 10.0.0.1");
    });
    const { url, cookie } = await open(app);
    const answer = await app.post(
      provider.answer({ nameId: "rita@example.com", signInUrl: url }),
      cookie,
    );
    expect(answer.headers.get("location")).toBe("/login?sso=unavailable");
  });

  test("the tile of the provider starts a sign-in here, and cannot loop", async () => {
    const app = mount();
    const unasked = provider.answer({ nameId: "rita@example.com" });
    // Also with a sign-in left half way.
    const { cookie } = await open(app);
    const restarted = await app.post(unasked, cookie);
    expect(restarted.headers.get("location")).toBe(app.loginPath);
    const tile = restarted.headers.getSetCookie()[0]?.split(";")[0];
    expect((await app.post(unasked, `${cookie}; ${tile}`)).headers.get("location")).toBe(
      "/login?sso=not_requested",
    );
  });

  test("refuse an enormous answer without reading it whole", async () => {
    const app = mount();
    const answer = await app.post("a".repeat(300_000));
    expect(answer.headers.get("location")).toBe("/login?sso=invalid_response");
    expect(app.errors[0]).toHaveProperty("cause", "the answer is too large");
  });
});
