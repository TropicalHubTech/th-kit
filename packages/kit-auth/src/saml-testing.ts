// A fake identity provider and the rules every SAML request store must keep.
// The fake signs with `node:crypto` alone, over XML it writes already canonical, so it does not share a line with the library that
// checks it.
import { createHash, createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { describe, expect, test } from "bun:test";
import { AuthDeclarationError } from "./errors.ts";
import type { SamlIdentityProvider } from "./saml-metadata.ts";
import type { SamlRequestRecord, SamlRequestStore } from "./saml-store.ts";

const C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const PROTOCOL = "urn:oasis:names:tc:SAML:2.0:protocol";
const ASSERTION = "urn:oasis:names:tc:SAML:2.0:assertion";
const MINUTE_MS = 60_000;

export interface FakeSamlAnswer {
  /** The Name ID: usually the e-mail. */
  nameId: string;
  /** The URL `start` answered; its request is the one replied to. Leave it out for the provider's own tile. */
  signInUrl?: string;
  attributes?: Record<string, string | readonly string[]>;
  /** What is signed. Default `assertion`, as Microsoft Entra ID does; Google Workspace signs the `response`. */
  signed?: "assertion" | "response" | "none";
  /** Break one rule on purpose. */
  audience?: string;
  recipient?: string;
  issuer?: string;
  inResponseTo?: string | null;
  /** When the provider answered (default now); the answer lives five minutes. */
  issuedAt?: Date;
  /** The provider says no instead of naming a person. */
  isDenied?: boolean;
  /** Changes the assertion before it is signed: a provider that gets it wrong. */
  craft?: (assertion: string) => string;
  /** Changes the XML after it was signed, as an attacker in the middle would. */
  tamper?: (xml: string) => string;
}

export interface FakeIdentityProvider {
  /** For the `identityProvider` of `defineSaml`. */
  config: SamlIdentityProvider;
  /** The metadata file a real provider exports. */
  metadata(): string;
  /** The `SAMLResponse` field the browser posts to the ACS. */
  answer(answer: FakeSamlAnswer): string;
}

const der = (tag: number, ...parts: Uint8Array[]): Buffer => {
  const body = Buffer.concat(parts);
  const length =
    body.length < 128
      ? [body.length]
      : body.length < 256
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};

/** The smallest self-signed certificate around a key: Node can read certificates but not make them. */
function selfSign(publicKey: KeyObject, privateKey: KeyObject): string {
  const oid = (hex: string) => der(0x06, Buffer.from(hex, "hex"));
  const algorithm = der(0x30, oid("2a864886f70d01010b"), Buffer.from([0x05, 0x00])); // sha256WithRSAEncryption
  const name = der(
    0x30,
    der(0x31, der(0x30, oid("550403"), der(0x0c, Buffer.from("Fake identity provider")))),
  );
  const body = der(
    0x30,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([1])),
    algorithm,
    name,
    der(0x30, der(0x17, Buffer.from("200101000000Z")), der(0x17, Buffer.from("491231000000Z"))),
    name,
    publicKey.export({ type: "spki", format: "der" }),
  );
  const signature = createSign("RSA-SHA256").update(body).sign(privateKey);
  return der(0x30, body, algorithm, der(0x03, Buffer.from([0]), signature)).toString("base64");
}

const escapeText = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** An identity provider for tests and local development. It never runs in production. */
export function createFakeIdentityProvider(options: {
  entityId?: string;
  signInUrl?: string;
  acsUrl: string;
  audience: string;
}): FakeIdentityProvider {
  if (Bun.env.NODE_ENV === "production")
    throw new AuthDeclarationError(
      "createFakeIdentityProvider signs in anybody: it never runs in production.",
    );
  const entityId = options.entityId ?? "https://idp.example.com/entity";
  const signInUrl = options.signInUrl ?? "https://idp.example.com/sign-in";
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const certificate = selfSign(publicKey, privateKey);

  /** Puts an enveloped signature right after the Issuer of the element `id`, whose XML is already canonical. */
  const sign = (xml: string, id: string, issuer: string): string => {
    const digest = createHash("sha256").update(xml).digest("base64");
    const inner =
      `<ds:CanonicalizationMethod Algorithm="${C14N}"></ds:CanonicalizationMethod>` +
      `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></ds:SignatureMethod>` +
      `<ds:Reference URI="#${id}"><ds:Transforms><ds:Transform Algorithm="${DSIG}enveloped-signature"></ds:Transform>` +
      `<ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms>` +
      `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>` +
      `<ds:DigestValue>${digest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`;
    const value = createSign("RSA-SHA256")
      .update(`<ds:SignedInfo xmlns:ds="${DSIG}">${inner}`)
      .sign(privateKey, "base64");
    const signature =
      `<ds:Signature xmlns:ds="${DSIG}"><ds:SignedInfo>${inner}` +
      `<ds:SignatureValue>${value}</ds:SignatureValue></ds:Signature>`;
    return xml.replace(issuer, () => issuer + signature);
  };

  const requestIdOf = (url: string): string => {
    const request = new URL(url).searchParams.get("SAMLRequest") ?? "";
    const xml = inflateRawSync(Buffer.from(request, "base64")).toString("utf8");
    return /\bID="([^"]+)"/.exec(xml)?.[1] ?? "";
  };

  return {
    config: { entityId, signInUrl, certificates: [certificate] },

    metadata: () =>
      `<?xml version="1.0"?><EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${escapeAttribute(entityId)}">` +
      `<IDPSSODescriptor protocolSupportEnumeration="${PROTOCOL}"><KeyDescriptor use="signing"><KeyInfo xmlns="${DSIG}">` +
      `<X509Data><X509Certificate>${certificate}</X509Certificate></X509Data></KeyInfo></KeyDescriptor>` +
      `<SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="${escapeAttribute(signInUrl)}"/>` +
      `</IDPSSODescriptor></EntityDescriptor>`,

    answer(answer) {
      const at = answer.issuedAt ?? new Date();
      const issuedAt = at.toISOString();
      const expiresAt = new Date(at.getTime() + 5 * MINUTE_MS).toISOString();
      const requestId =
        answer.inResponseTo === undefined
          ? answer.signInUrl
            ? requestIdOf(answer.signInUrl)
            : null
          : answer.inResponseTo;
      const inResponseTo = requestId ? ` InResponseTo="${escapeAttribute(requestId)}"` : "";
      const recipient = escapeAttribute(answer.recipient ?? options.acsUrl);
      const issuer = `<saml:Issuer>${escapeText(answer.issuer ?? entityId)}</saml:Issuer>`;
      const assertionId = `_${crypto.randomUUID()}`;
      const responseId = `_${crypto.randomUUID()}`;
      const signed = answer.signed ?? "assertion";

      const attributes = Object.entries(answer.attributes ?? {})
        .map(
          ([name, values]) =>
            `<saml:Attribute Name="${escapeAttribute(name)}">` +
            [values]
              .flat()
              .map((value) => `<saml:AttributeValue>${escapeText(value)}</saml:AttributeValue>`)
              .join("") +
            `</saml:Attribute>`,
        )
        .join("");
      let assertion =
        `<saml:Assertion xmlns:saml="${ASSERTION}" ID="${assertionId}" IssueInstant="${issuedAt}" Version="2.0">${issuer}` +
        `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${escapeText(answer.nameId)}</saml:NameID>` +
        `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer">` +
        `<saml:SubjectConfirmationData${inResponseTo} NotOnOrAfter="${expiresAt}" Recipient="${recipient}"></saml:SubjectConfirmationData>` +
        `</saml:SubjectConfirmation></saml:Subject>` +
        `<saml:Conditions NotBefore="${issuedAt}" NotOnOrAfter="${expiresAt}"><saml:AudienceRestriction>` +
        `<saml:Audience>${escapeText(answer.audience ?? options.audience)}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
        (attributes ? `<saml:AttributeStatement>${attributes}</saml:AttributeStatement>` : "") +
        `</saml:Assertion>`;
      if (answer.craft) assertion = answer.craft(assertion);
      if (signed === "assertion") assertion = sign(assertion, assertionId, issuer);

      // The Issuer of the Response declares its own prefix, as canonical XML writes it.
      const outerIssuer = issuer.replace(
        "<saml:Issuer>",
        `<saml:Issuer xmlns:saml="${ASSERTION}">`,
      );
      const status = answer.isDenied
        ? `<samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Responder"></samlp:StatusCode>`
        : `<samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"></samlp:StatusCode>`;
      let xml =
        `<samlp:Response xmlns:samlp="${PROTOCOL}" Destination="${recipient}" ID="${responseId}"${inResponseTo} IssueInstant="${issuedAt}" Version="2.0">` +
        `${outerIssuer}<samlp:Status>${status}</samlp:Status>${answer.isDenied ? "" : assertion}</samlp:Response>`;
      if (signed === "response") xml = sign(xml, responseId, outerIssuer);
      return Buffer.from(answer.tamper ? answer.tamper(xml) : xml).toString("base64");
    },
  };
}

export interface SamlStoreConformanceSetup {
  /** A store over a clean place, or one whose rows no other test reads. */
  store: SamlRequestStore;
}

/** Declares the rules of the store against `setup`, in the file of the test that calls it. */
export function runSamlStoreConformance(
  name: string,
  setup: () => Promise<SamlStoreConformanceSetup>,
  skip = false,
) {
  const suite = skip ? describe.skip : describe;
  suite(`saml request store conformance: ${name}`, () => {
    const now = new Date(Date.UTC(2030, 0, 1));
    const later = (ms: number) => new Date(now.getTime() + ms);
    const record = (): SamlRequestRecord => ({
      id: `_${crypto.randomUUID()}`,
      browserHash: "b".repeat(64),
      returnTo: "/tickets?page=2",
      createdAt: now,
      expiresAt: later(MINUTE_MS),
      spentAt: null,
    });

    test("a request comes back as it was kept, and an unknown one does not exist", async () => {
      const { store } = await setup();
      const request = record();
      await store.insert(request);
      expect(await store.find(request.id)).toEqual(request);
      expect(await store.find("_unknown")).toBeNull();
    });

    test("spending is for exactly one caller, even when they come together", async () => {
      const { store } = await setup();
      const request = record();
      await store.insert(request);
      const answers = await Promise.all(
        Array.from({ length: 8 }, () => store.spend(request.id, later(1))),
      );
      expect(answers.filter(Boolean)).toHaveLength(1);
      expect((await store.find(request.id))?.spentAt).toEqual(later(1));
    });

    test("an expired or unknown request cannot be spent", async () => {
      const { store } = await setup();
      const request = record();
      await store.insert(request);
      expect(await store.spend(request.id, request.expiresAt)).toBe(false);
      expect(await store.spend("_unknown", now)).toBe(false);
    });

    test("purging removes only what expired", async () => {
      const { store } = await setup();
      const old = record();
      const open = { ...record(), expiresAt: later(2 * MINUTE_MS) };
      await store.insert(old);
      await store.insert(open);
      await store.purge(later(MINUTE_MS + 1));
      expect(await store.find(old.id)).toBeNull();
      expect(await store.find(open.id)).not.toBeNull();
    });
  });
}
