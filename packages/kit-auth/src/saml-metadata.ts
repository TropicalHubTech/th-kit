// What an identity provider publishes about itself (its metadata file), read into the declaration of `defineSaml`.
import { X509Certificate } from "node:crypto";
import { DOMParser } from "@xmldom/xmldom";
import { AuthDeclarationError } from "./errors.ts";

const METADATA_NS = "urn:oasis:names:tc:SAML:2.0:metadata";
const SIGNATURE_NS = "http://www.w3.org/2000/09/xmldsig#";
const REDIRECT_BINDING = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect";

/** The identity provider (Microsoft Entra ID, Google Workspace, Okta, ADFS) whose answers are trusted. */
export interface SamlIdentityProvider {
  entityId: string;
  /** Where the browser is sent to sign in (HTTP-Redirect binding). */
  signInUrl: string;
  /** Signing certificates (PEM or bare base64). List the old and the new one while the provider rotates them. */
  certificates: readonly string[];
}

const refuse = (problem: string): never => {
  throw new AuthDeclarationError(`Identity provider metadata: ${problem}`);
};

/** Any accepted spelling of a certificate to PEM, refused at boot when it is not one. */
export function readCertificate(certificate: string): string {
  const base64 = certificate.replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");
  try {
    return new X509Certificate(Buffer.from(base64, "base64")).toString();
  } catch {
    return refuse("a signing certificate cannot be read. Ask for the metadata file again.");
  }
}

/** Reads the metadata XML the identity provider exports. It decides who is trusted: take it from its administrator, never from a visitor. */
export function readIdentityProviderMetadata(xml: string): SamlIdentityProvider {
  if (/<!DOCTYPE/i.test(xml)) refuse("a DOCTYPE is not allowed.");
  const problems: string[] = [];
  const note = (message: string) => void problems.push(message);
  let root: Element | null = null;
  try {
    const parser = new DOMParser({
      errorHandler: { warning: note, error: note, fatalError: note },
    });
    root = parser.parseFromString(xml.trim(), "text/xml")?.documentElement ?? null;
  } catch {
    // Answered below with the same words as any other unreadable file.
  }
  if (!root || problems.length > 0) return refuse("the file is not readable XML.");
  if (root.localName !== "EntityDescriptor" || root.namespaceURI !== METADATA_NS)
    refuse(
      "expected one EntityDescriptor at the root. Export the metadata of this application only.",
    );

  const descriptors = Array.from(root.getElementsByTagNameNS(METADATA_NS, "IDPSSODescriptor"));
  const [descriptor] = descriptors;
  if (!descriptor || descriptors.length > 1)
    return refuse(
      "expected one IDPSSODescriptor. This may be the file of the application, not of the provider.",
    );
  if (/^(true|1)$/.test(descriptor.getAttribute("WantAuthnRequestsSigned") ?? ""))
    refuse(
      "the provider requires signed requests, which the kit does not send. Turn that off there.",
    );

  const certificates = Array.from(descriptor.getElementsByTagNameNS(METADATA_NS, "KeyDescriptor"))
    .filter((key) => key.getAttribute("use") !== "encryption")
    .flatMap((key) => Array.from(key.getElementsByTagNameNS(SIGNATURE_NS, "X509Certificate")))
    .map((certificate) => readCertificate(certificate.textContent ?? ""));
  if (certificates.length === 0) refuse("there is no signing certificate.");

  const signInUrl = Array.from(
    descriptor.getElementsByTagNameNS(METADATA_NS, "SingleSignOnService"),
  )
    .find((service) => service.getAttribute("Binding") === REDIRECT_BINDING)
    ?.getAttribute("Location");
  if (!signInUrl) return refuse("there is no SingleSignOnService with the HTTP-Redirect binding.");

  return {
    entityId: root.getAttribute("entityID") || refuse("the entityID is missing."),
    signInUrl,
    certificates: [...new Set(certificates)],
  };
}
