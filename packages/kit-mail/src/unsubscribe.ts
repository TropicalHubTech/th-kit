import { timingSafeEqual } from "node:crypto";

// Unsubscribe plumbing for opt-out mail: a signed link (never expires, because an unsubscribe link must keep working) and the
// headers that make mail clients show their own "Unsubscribe" button (RFC 2369 and 8058). The consumer owns the page and the store.

export interface UnsubscribeClaims {
  address: string;
  category: string;
}

const toBase64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toBase64Url(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))),
  );
}

export interface UnsubscribeSigner {
  create(claims: UnsubscribeClaims): Promise<string>;
  /** The claims, or null for anything tampered with or malformed. */
  verify(token: string): Promise<UnsubscribeClaims | null>;
}

/**
 * Signs and verifies unsubscribe tokens (HMAC-SHA256, payload `{ e: address, c: category }` in base64url) with a secret of at least 16
 * characters (`minSecretLength` changes the floor; the default stays 16). The format is fixed on purpose: a link already sitting in someone's inbox must verify forever.
 */
export function createUnsubscribeSigner(
  secret: string,
  options: { minSecretLength?: number } = {},
): UnsubscribeSigner {
  const minSecretLength = options.minSecretLength ?? 16;
  if (secret.length < minSecretLength)
    throw new Error(
      `createUnsubscribeSigner: the secret must be at least ${minSecretLength} characters.`,
    );
  return {
    async create(claims) {
      const payload = Buffer.from(
        JSON.stringify({ e: claims.address.trim().toLowerCase(), c: claims.category }),
      ).toString("base64url");
      return `${payload}.${await sign(secret, payload)}`;
    },
    async verify(token) {
      const [payload, signature, ...rest] = token.split(".");
      if (!payload || !signature || rest.length > 0) return null;
      const given = Buffer.from(signature);
      const expected = Buffer.from(await sign(secret, payload));
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      try {
        const parsed = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
          e?: unknown;
          c?: unknown;
        };
        return typeof parsed.e === "string" && typeof parsed.c === "string"
          ? { address: parsed.e, category: parsed.c }
          : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * The two headers for one-click unsubscribe. `url` must be https and absolute; `allowInsecure: true` also accepts http, for
 * local development and E2E (never in production: mail clients ignore a non-https one-click link).
 */
export function unsubscribeHeaders(
  url: string,
  options: { allowInsecure?: boolean } = {},
): Record<string, string> {
  const scheme = options.allowInsecure ? /^https?:\/\//i : /^https:\/\//i;
  if (!scheme.test(url) || /[<>\r\n]/.test(url))
    throw new Error(
      options.allowInsecure
        ? "unsubscribeHeaders: the URL must be an absolute http or https URL."
        : "unsubscribeHeaders: the URL must be an absolute https URL (one-click unsubscribe requires https). For local development pass { allowInsecure: true }.",
    );
  return { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" };
}

/** Who asked not to receive a category. The consumer backs it with its own table. */
export interface SuppressionList {
  isSuppressed(address: string, context: { template: string; category: string }): Promise<boolean>;
}

export const NO_SUPPRESSIONS: SuppressionList = { isSuppressed: async () => false };

/** An in-memory list for tests. `add(address)` suppresses every category; `add(address, category)` just that one. */
export function createMemorySuppressionList(): SuppressionList & {
  add(address: string, category?: string): void;
} {
  const entries = new Set<string>();
  return {
    add: (address, category = "*") =>
      void entries.add(`${address.trim().toLowerCase()}\u0000${category}`),
    async isSuppressed(address, { category }) {
      const key = address.trim().toLowerCase();
      return entries.has(`${key}\u0000*`) || entries.has(`${key}\u0000${category}`);
    },
  };
}
