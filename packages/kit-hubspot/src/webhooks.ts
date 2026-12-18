import { createHmac, timingSafeEqual } from "node:crypto";

export interface WebhookRequest {
  method: string;
  /** The full https URL HubSpot called (http only with `shouldAllowHttp`). Behind a proxy, rebuild the public one. */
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

/** The twelve characters HubSpot decodes before signing, whatever the case of their escape. */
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
    .replace(
      /%(?:3A|2F|3F|40|21|24|27|28|29|2A|2C|3B)/gi,
      (code) => DECODED[code.toUpperCase()] ?? code,
    );
  return `${withoutFragment.slice(0, start + 1)}${query}`;
}

/** A v3 signature is the base64 of a SHA-256. */
const SIGNATURE_SHAPE = /^[A-Za-z0-9+/]{43}=$/;

/**
 * The `X-HubSpot-Signature-v3` value of a request: HMAC-SHA256 over method, URI, raw body and timestamp, in base64. For a test or
 * a fake that signs what it sends.
 */
export function computeWebhookSignature(
  request: Pick<WebhookRequest, "method" | "url" | "body"> & { timestamp: string },
  clientSecret: string,
): string {
  return createHmac("sha256", clientSecret)
    .update(
      `${request.method.toUpperCase()}${signedUri(request.url)}${request.body}${request.timestamp}`,
    )
    .digest("base64");
}

/**
 * What can be said without the secret: the signature has the shape of a SHA-256 in base64, the timestamp is digits and the
 * request is at most 5 minutes away from `now` (default: the clock). A cheap first filter before the secret is looked up.
 */
export function couldBeWebhookRequest(
  request: Pick<WebhookRequest, "signature" | "timestamp">,
  options: { now?: number },
): boolean {
  const { signature, timestamp } = request;
  if (!signature || !SIGNATURE_SHAPE.test(signature)) return false;
  if (!timestamp || !/^\d+$/.test(timestamp)) return false;
  return Math.abs((options.now ?? Date.now()) - Number(timestamp)) <= WEBHOOK_TOLERANCE_MS;
}

/**
 * Verifies a HubSpot webhook signature v3: HMAC-SHA256 with the app's client secret over method, URI, raw body and timestamp,
 * compared in constant time, for requests at most 5 minutes old. Pure: nothing is read or written.
 */
export function verifyWebhookSignature(
  request: WebhookRequest,
  options: {
    clientSecret: string;
    now?: number;
    /** True: a `http://` URL is accepted, for whoever signs the public address configured in the app, loopback in development. */
    shouldAllowHttp?: boolean;
  },
): WebhookVerification {
  if (!request.signature) return { valid: false, reason: "missing_signature" };
  if (!request.timestamp || !/^\d{1,16}$/.test(request.timestamp))
    return { valid: false, reason: "missing_timestamp" };
  const age = (options.now ?? Date.now()) - Number(request.timestamp);
  if (Math.abs(age) > WEBHOOK_TOLERANCE_MS) return { valid: false, reason: "stale_timestamp" };
  const isHttps = request.url.startsWith("https://");
  if (!isHttps && !(options.shouldAllowHttp && request.url.startsWith("http://")))
    return { valid: false, reason: "url_not_https" };
  // An empty secret would accept a signature anyone can compute.
  if (!options.clientSecret || !SIGNATURE_SHAPE.test(request.signature))
    return { valid: false, reason: "bad_signature" };
  const expected = computeWebhookSignature(
    { ...request, timestamp: request.timestamp },
    options.clientSecret,
  );
  const given = Buffer.from(request.signature);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted)
    ? { valid: true }
    : { valid: false, reason: "bad_signature" };
}
