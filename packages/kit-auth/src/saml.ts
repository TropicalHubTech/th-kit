// Single sign-on by SAML 2.0: the person signs in at the identity provider of their company, and the kit answers who they are.
// `node-saml` checks signatures, times, issuer and audience. The kit adds what makes an answer safe to act on: it must reply to a
// request this application made, from the browser that started it, once, for this address, about an e-mail of an allowed domain.
// Finding or creating the account and opening the session stay yours.
import { SAML, SamlStatusError, ValidateInResponseTo, type Profile } from "@node-saml/node-saml";
import { generateToken, hashToken, safeEqualHex, TOKEN_PATTERN } from "./crypto.ts";
import { AuthDeclarationError } from "./errors.ts";
import { normalizeEmail } from "./protocol.ts";
import { SamlError } from "./saml-error.ts";
import { readCertificate, type SamlIdentityProvider } from "./saml-metadata.ts";
import type { SamlRequestRecord, SamlRequestStore } from "./saml-store.ts";

export { SamlError, type SamlErrorCode } from "./saml-error.ts";
export { readIdentityProviderMetadata, type SamlIdentityProvider } from "./saml-metadata.ts";
export {
  createMemorySamlStore,
  type SamlRequestRecord,
  type SamlRequestStore,
} from "./saml-store.ts";
export { createSamlRoutes, type SamlRoutes, type SamlRoutesOptions } from "./saml-http.ts";

const MINUTE_MS = 60_000;
const BEARER = "urn:oasis:names:tc:SAML:2.0:cm:bearer";
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Printable ASCII only: lower-casing some other letters answers an ASCII one, and so the address of somebody else. */
const EMAIL_PATTERN = /^[!-?A-~]+@[!-?A-~]+$/;
const DOMAIN_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export interface SamlDeclaration {
  /** The name of your application at the provider ("Entity ID", "Identifier", "Audience"). */
  entityId: string;
  /** The address that receives the answer ("ACS URL", "Reply URL"), ending in `/acs`, exactly as registered at the provider. */
  acsUrl: string;
  /** From `readIdentityProviderMetadata(xml)`, or written by hand. */
  identityProvider: SamlIdentityProvider;
  /** The e-mail domains this provider may answer for. Without it, whoever runs the provider could sign in as anybody. */
  emailDomains: readonly string[];
  store: SamlRequestStore;
  /** The attribute that carries the e-mail. Default: the Name ID. */
  emailAttribute?: string;
  /** How long a person has to sign in at the provider. Default 10 minutes. */
  requestLifeMs?: number;
  /** Tolerated difference between the two clocks. Default 2 minutes. */
  clockSkewMs?: number;
}

/** Who the provider says the person is, already verified. */
export interface SamlIdentity {
  /** In the form `normalizeEmail` answers. */
  email: string;
  nameId: string | null;
  attributes: Record<string, string[]>;
  /** A path of your application, safe to redirect to. */
  returnTo: string;
}

export interface SamlStart {
  /** Send the browser here. */
  url: string;
  /** Keep it in a cookie that survives a POST from another site (`SameSite=None`), and hand it to `finish`. */
  browserToken: string;
  expiresInMs: number;
}

export interface Saml {
  readonly entityId: string;
  readonly acsUrl: string;
  /** The metadata of your application, for the administrator of the provider. */
  metadata(): string;
  /** Begins a sign-in. Pass the browser token of an earlier one still open, so that two tabs do not undo each other. */
  start(input: { returnTo?: string | null; browserToken?: string | null }): Promise<SamlStart>;
  /** Reads the answer posted to the ACS. Throws `SamlError`. */
  finish(input: {
    samlResponse: string | null | undefined;
    browserToken: string | null | undefined;
  }): Promise<SamlIdentity>;
}

function readUrl(where: string, value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  const isLocalHttp = url?.protocol === "http:" && LOOPBACK.has(url.hostname);
  if (!url || (url.protocol !== "https:" && !isLocalHttp))
    throw new AuthDeclarationError(
      `defineSaml: ${where} "${value}" must be an https address (http only on localhost).`,
    );
  return value;
}

function readDuration(where: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new AuthDeclarationError(
      `defineSaml: ${where} must be a whole number of milliseconds from ${min} to ${max}, got ${value}.`,
    );
  return value;
}

/** A path inside the application, encoded for a header, or "/" when it is anything a browser could read as another site. */
function readReturnPath(value: string | null | undefined): string {
  if (!value || value.length > 1_000 || !/^\/(?![/\\])[^\\\p{Cc}]*$/u.test(value)) return "/";
  const base = "http://path.invalid";
  if (!URL.canParse(value, base)) return "/";
  const url = new URL(value, base);
  const path = url.pathname + url.search + url.hash;
  // "/.//other.example" is resolved to "//other.example".
  return url.origin === base && !path.startsWith("//") ? path : "/";
}

/** Addresses are the same however the host is capitalized or its default port written. */
const isSameUrl = (value: unknown, expected: string): boolean =>
  typeof value === "string" &&
  URL.canParse(value) &&
  new URL(value).href === new URL(expected).href;

// Checking a signature costs the square of some element counts, and anybody can post here: a crafted answer of 200 KB would hold
// the process for seconds. A real one has one or two signatures and, with 150 groups, some hundred elements and attributes.
const MAX_XML_CHARS = 131_072;
const MAX_TAGS_AND_ATTRIBUTES = 2_000;
const MAX_PER_SIGNATURE_PART = 4;

/** The XML of an answer small enough to be checked, or null. */
function readXml(samlResponse: string): string | null {
  if (samlResponse.length > MAX_XML_CHARS * 1.5) return null;
  const xml = Buffer.from(samlResponse, "base64").toString("utf8");
  if (xml.length > MAX_XML_CHARS) return null;
  if ((xml.match(/[<=]/g)?.length ?? 0) > MAX_TAGS_AND_ATTRIBUTES) return null;
  const parts =
    xml.match(/<[^\s<>/]*(?:Signature|SignedInfo|Reference|Transform)(?=[\s/>])/g) ?? [];
  const counts = Map.groupBy(parts, (tag) => tag.slice(tag.indexOf(":") + 1));
  return [...counts.values()].some((tags) => tags.length > MAX_PER_SIGNATURE_PART) ? null : xml;
}

/** Whether the answer says which request it replies to. Only a hint of what to do next: the verified part is checked later. */
const namesRequest = (xml: string): boolean => {
  const root = /<(?:[^\s<>:/]+:)?Response(\s[^>]*)>/.exec(xml)?.[1];
  return root === undefined || /\sInResponseTo\s*=/.test(root);
};

const asTexts = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === "string",
  );

/** Read from the assertion itself: on the profile, an attribute may have taken the place of a missing Name ID. */
const subjectOf = (profile: Profile): Record<string, any> | undefined =>
  (profile.getAssertion?.() as Record<string, any> | undefined)?.Assertion?.Subject?.[0];

/** Declares single sign-on with one identity provider. A wrong declaration fails now, with the fix in the message. */
export function defineSaml(declaration: SamlDeclaration): Saml {
  const { entityId, store, emailAttribute } = declaration;
  const acsUrl = readUrl("acsUrl", declaration.acsUrl);
  if (!/^https?:\/\/[^/?#]+\/[^?#]+\/acs$/.test(acsUrl))
    throw new AuthDeclarationError(
      `defineSaml: acsUrl "${acsUrl}" must end in "/acs" below a path of its own, e.g. https://app.example.com/auth/saml/acs.`,
    );
  if (!entityId?.trim())
    throw new AuthDeclarationError(
      "defineSaml: entityId is empty. Use the name registered at the provider.",
    );
  const { identityProvider } = declaration;
  if (!identityProvider.entityId || identityProvider.certificates.length === 0)
    throw new AuthDeclarationError(
      "defineSaml: identityProvider needs its entityId and at least one certificate. Pass readIdentityProviderMetadata(xml).",
    );
  const signInUrl = readUrl("identityProvider.signInUrl", identityProvider.signInUrl);
  const certificates = identityProvider.certificates.map(readCertificate);
  const domains = new Set(declaration.emailDomains.map((domain) => domain.trim().toLowerCase()));
  if (domains.size === 0 || [...domains].some((domain) => !DOMAIN_PATTERN.test(domain)))
    throw new AuthDeclarationError(
      'defineSaml: emailDomains lists the domains this provider answers for, e.g. ["example.com"], without "@" or "*".',
    );
  const requestLifeMs = readDuration(
    "requestLifeMs",
    declaration.requestLifeMs ?? 10 * MINUTE_MS,
    MINUTE_MS,
    60 * MINUTE_MS,
  );
  const clockSkewMs = readDuration(
    "clockSkewMs",
    declaration.clockSkewMs ?? 2 * MINUTE_MS,
    0,
    10 * MINUTE_MS,
  );

  /** One per sign-in: what `node-saml` asks of its cache is answered for this browser only. */
  const engineFor = (requests: {
    save?: (id: string, createdAt: Date) => Promise<void>;
    /** The open request of this browser. */
    find?: (id: string) => Promise<SamlRequestRecord | null>;
    spend?: (id: string) => Promise<boolean>;
  }) =>
    new SAML({
      issuer: entityId,
      audience: entityId,
      callbackUrl: acsUrl,
      entryPoint: signInUrl,
      idpIssuer: identityProvider.entityId,
      idpCert: certificates,
      // The provider decides how the person proves who they are and which Name ID it sends: asking for a kind makes some refuse.
      identifierFormat: null,
      disableRequestedAuthnContext: true,
      // Providers sign the answer, the assertion or both. One is required, and only what it covers is read.
      wantAssertionsSigned: false,
      wantAuthnResponseSigned: false,
      acceptedClockSkewMs: clockSkewMs,
      // Every assertion must name, under the signature, a request that is spent once: that already refuses a replay.
      validateInResponseTo: ValidateInResponseTo.always,
      rejectReplayedAssertions: false,
      requestIdExpirationPeriodMs: requestLifeMs,
      cacheProvider: {
        async saveAsync(id, value) {
          const createdAt = new Date(value);
          await requests.save?.(id, createdAt);
          return { value, createdAt: createdAt.getTime() };
        },
        async getAsync(id) {
          return (await requests.find?.(id))?.createdAt.toISOString() ?? null;
        },
        async consumeAsync(id) {
          const record = await requests.find?.(id);
          return record && (await requests.spend?.(id)) ? record.createdAt.toISOString() : null;
        },
        async removeAsync(id) {
          // Asked after a signed failure. Whoever posts may name the request of somebody else, so it must be of this browser.
          return id && (await requests.find?.(id)) && (await requests.spend?.(id)) ? id : null;
        },
      },
    });

  /** `node-saml` only warns about the recipient: an answer meant for another address must not count here. */
  const isForThisAddress = (profile: Profile): boolean => {
    return (subjectOf(profile)?.SubjectConfirmation ?? []).some(
      (confirmation: Record<string, any>) => {
        const data = confirmation.SubjectConfirmationData?.[0]?.$;
        return (
          confirmation.$?.Method === BEARER &&
          isSameUrl(data?.Recipient, acsUrl) &&
          Date.parse(data.NotOnOrAfter) + clockSkewMs > Date.now() &&
          (data.InResponseTo === undefined || data.InResponseTo === profile.inResponseTo)
        );
      },
    );
  };

  return {
    entityId,
    acsUrl,

    metadata: () => engineFor({}).generateServiceProviderMetadata(null, null),

    async start({ returnTo, browserToken: earlier }) {
      const browserToken = earlier && TOKEN_PATTERN.test(earlier) ? earlier : generateToken();
      await store.purge(new Date());
      const engine = engineFor({
        save: (id, createdAt) =>
          store.insert({
            id,
            browserHash: hashToken(browserToken),
            returnTo: readReturnPath(returnTo),
            createdAt,
            expiresAt: new Date(createdAt.getTime() + requestLifeMs),
            spentAt: null,
          }),
      });
      const url = await engine.getAuthorizeUrlAsync("", undefined, {});
      return { url, browserToken, expiresInMs: requestLifeMs };
    },

    async finish({ samlResponse, browserToken }) {
      const xml = samlResponse ? readXml(samlResponse) : null;
      if (!samlResponse || !xml)
        throw new SamlError("invalid_response", {
          cause: "no answer, or one too large to be real",
        });
      if (!namesRequest(xml)) throw new SamlError("not_requested");
      const browserHash =
        browserToken && TOKEN_PATTERN.test(browserToken) ? hashToken(browserToken) : null;
      let asked = false;
      let request: SamlRequestRecord | null = null;
      let isSpentHere = false;
      const engine = engineFor({
        async find(id) {
          asked = true;
          const record = await store.find(id);
          request =
            record && browserHash && safeEqualHex(record.browserHash, browserHash) ? record : null;
          return request;
        },
        async spend(id) {
          isSpentHere = await store.spend(id, new Date());
          // Too late, or another copy of the answer won: for this one the request is gone.
          if (!isSpentHere) request = null;
          return isSpentHere;
        },
      });

      let profile: Profile | null;
      try {
        ({ profile } = await engine.validatePostResponseAsync({ SAMLResponse: samlResponse }));
      } catch (cause) {
        if (cause instanceof SamlStatusError) throw new SamlError("denied", { cause });
        if (asked && !request) throw new SamlError("request_expired", { cause });
        throw new SamlError("invalid_response", { cause });
      }
      // Whatever the library does with its cache, only the answer that spent the request counts.
      const answered = request as SamlRequestRecord | null;
      if (!profile || !answered || !isSpentHere || profile.inResponseTo !== answered.id)
        throw new SamlError("invalid_response", { cause: "the answer names no request" });
      if (!isForThisAddress(profile))
        throw new SamlError("invalid_response", { cause: "the answer is for another address" });

      const attributes = Object.fromEntries(
        Object.entries(profile.attributes ?? {}).map(([name, value]) => [name, asTexts(value)]),
      );
      const [nameId = null] = asTexts(subjectOf(profile)?.NameID?.[0]?._);
      const [sent = "", ...others] = emailAttribute
        ? (attributes[emailAttribute] ?? [])
        : [nameId ?? ""];
      if (others.length > 0 || !EMAIL_PATTERN.test(sent.trim()))
        throw new SamlError("email_missing");
      const email = normalizeEmail(sent);
      const domain = email.slice(email.indexOf("@") + 1);
      if (!domains.has(domain))
        throw new SamlError("email_not_allowed", { cause: `domain ${domain}` });
      return { email, nameId, attributes, returnTo: answered.returnTo };
    },
  };
}
