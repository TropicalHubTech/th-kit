import { createHmac, timingSafeEqual } from "node:crypto";

export interface WebhookRequest {
  method: string;
  /** The full https URL HubSpot called. Behind a proxy, rebuild the public one. */
  url: string;
  /** The raw body, exactly as received: parsing and serializing again changes the signature. */
  body: string;
  /** `X-HubSpot-Signature-v3` header. */
  signature: string | null | undefined;
  /** `X-HubSpot-Request-Timestamp` header, in milliseconds. */
  timestamp: string | null | undefined;
}

export type WebhookVerification =
  | { valid: true }
  | {
      valid: false;
      reason:
        | "missing_signature"
        | "missing_timestamp"
        | "stale_timestamp"
        | "url_not_https"
        | "bad_signature";
    };

export const WEBHOOK_TOLERANCE_MS = 5 * 60 * 1000;

/** Uppercase only, as in HubSpot's reference code. */
const DECODED: Record<string, string> = {
  "%3A": ":",
  "%2F": "/",
  "%3F": "?",
  "%40": "@",
  "%21": "!",
  "%24": "$",
  "%27": "'",
  "%28": "(",
  "%29": ")",
  "%2A": "*",
  "%2C": ",",
  "%3B": ";",
};

/** HubSpot signs the URL without fragment and with these characters decoded in the query string. */
function signedUri(url: string): string {
  const [withoutFragment = ""] = url.split("#");
  const start = withoutFragment.indexOf("?");
  if (start === -1) return withoutFragment;
  const query = withoutFragment
    .slice(start + 1)
    .replace(/%[0-9A-F]{2}/g, (code) => DECODED[code] ?? code);
  return `${withoutFragment.slice(0, start + 1)}${query}`;
}

/**
 * Verifies a HubSpot webhook signature v3: HMAC-SHA256 with the app's client secret over method, URI, raw body and timestamp,
 * compared in constant time, for requests at most 5 minutes old. Pure: nothing is read or written.
 */
export function verifyWebhookSignature(
  request: WebhookRequest,
  options: { clientSecret: string; now?: number },
): WebhookVerification {
  if (!request.signature) return { valid: false, reason: "missing_signature" };
  if (!request.timestamp || !/^\d{1,16}$/.test(request.timestamp))
    return { valid: false, reason: "missing_timestamp" };
  const age = (options.now ?? Date.now()) - Number(request.timestamp);
  if (Math.abs(age) > WEBHOOK_TOLERANCE_MS) return { valid: false, reason: "stale_timestamp" };
  if (!request.url.startsWith("https://")) return { valid: false, reason: "url_not_https" };
  // An empty secret would accept a signature anyone can compute.
  if (!options.clientSecret) return { valid: false, reason: "bad_signature" };
  const expected = createHmac("sha256", options.clientSecret)
    .update(
      `${request.method.toUpperCase()}${signedUri(request.url)}${request.body}${request.timestamp}`,
    )
    .digest("base64");
  const given = Buffer.from(request.signature);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted)
    ? { valid: true }
    : { valid: false, reason: "bad_signature" };
}
