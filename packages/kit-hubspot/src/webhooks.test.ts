import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  computeWebhookSignature,
  couldBeWebhookRequest,
  verifyWebhookSignature,
  type WebhookRequest,
} from "./webhooks.ts";

const TIMESTAMP = "1800000000000";

// Signature computed with `openssl dgst -sha256 -hmac`, over the URL with %3A %2F %40 of the query decoded.
const signed: WebhookRequest = {
  method: "POST",
  url: "https://hooks.example.com/hubspot/events?source=a%3Ab%2Fc%40d#ignored",
  body: '{"eventId":1}',
  timestamp: TIMESTAMP,
  signature: "eeZ1iWoEvXOMj0RL5WftJR2QylhUQw9S6Hr7bWe1zlE=",
};
const secret = { clientSecret: "test-client-secret", now: 1_800_000_000_000 };
const reasonOf = (request: Partial<WebhookRequest>, now = secret.now) => {
  const result = verifyWebhookSignature({ ...signed, ...request }, { ...secret, now });
  return result.valid ? "valid" : result.reason;
};

describe("webhook signature v3", () => {
  test("accepts HubSpot's signature over method, decoded URI, raw body and timestamp", () => {
    expect(reasonOf({})).toBe("valid");
  });

  test("decodes the escapes in either case, so %2f is signed as /", () => {
    // Signed with openssl over the URL with the escape decoded.
    const lowercase = {
      url: "https://hooks.example.com/h?u=a%2fb",
      body: "{}",
      signature: "T1Ze24MUGKgQY5nGB3uYNGBvt4o26R5Je7w9z2QXZuQ=",
    };
    expect(reasonOf(lowercase)).toBe("valid");
    expect(reasonOf({ ...lowercase, url: "https://hooks.example.com/h?u=a%2Fb" })).toBe("valid");
  });

  test("rejects any change to what was signed", () => {
    expect(reasonOf({ body: '{"eventId":2}' })).toBe("bad_signature");
    expect(reasonOf({ method: "PUT" })).toBe("bad_signature");
    expect(reasonOf({ url: "https://hooks.example.com/hubspot/events" })).toBe("bad_signature");
    expect(reasonOf({ signature: "short" })).toBe("bad_signature");
    expect(
      verifyWebhookSignature(signed, { clientSecret: "another-secret", now: secret.now }).valid,
    ).toBe(false);
  });

  test("rejects a request more than five minutes away from now, even correctly signed", () => {
    expect(reasonOf({}, secret.now + 300_000)).toBe("valid");
    expect(reasonOf({}, secret.now + 300_001)).toBe("stale_timestamp");
    expect(reasonOf({}, secret.now - 300_001)).toBe("stale_timestamp");
  });

  test("names what is missing instead of guessing", () => {
    expect(reasonOf({ signature: null })).toBe("missing_signature");
    expect(reasonOf({ timestamp: "soon" })).toBe("missing_timestamp");
    expect(reasonOf({ url: "http://hooks.example.com/hubspot/events" })).toBe("url_not_https");
  });
});

/** The URL as HubSpot signs it, written by hand: the twelve escapes decoded in the query string, the fragment cut. */
const MIXED_CASE: [string, string][] = [
  ["https://h.example.com/p?a=%3a%3A", "https://h.example.com/p?a=::"],
  ["https://h.example.com/p?a=%2f%2F&b=%3f%3F", "https://h.example.com/p?a=//&b=??"],
  ["https://h.example.com/p?a=%4o%40&b=%2a%2A", "https://h.example.com/p?a=%4o@&b=**"],
  ["https://h.example.com/p?a=%2c%2C%3b%3B", "https://h.example.com/p?a=,,;;"],
  ["https://h.example.com/p?a=%21%24%27%28%29", "https://h.example.com/p?a=!$'()"],
  // Not among the twelve, and escapes outside the query string: left as they are.
  ["https://h.example.com/p?a=%25%41%2g%7e", "https://h.example.com/p?a=%25%41%2g%7e"],
  ["https://h.example.com/p%2fq%3a?a=1#%3a", "https://h.example.com/p%2fq%3a?a=1"],
];

describe("the URI a webhook signature covers", () => {
  const hmac = (text: string) =>
    createHmac("sha256", secret.clientSecret).update(text).digest("base64");

  test.each(MIXED_CASE)("%s is signed as %s", (url, uri) => {
    const body = '{"a":1}';
    const signature = hmac(`POST${uri}${body}${signed.timestamp}`);
    expect(reasonOf({ url, body, signature })).toBe("valid");
    expect(
      computeWebhookSignature({ ...signed, url, body, timestamp: TIMESTAMP }, secret.clientSecret),
    ).toBe(signature);
  });
});

describe("the timestamp of a webhook", () => {
  test("may be zero padded past 16 digits, as couldBeWebhookRequest also reads it", () => {
    const timestamp = `0000${TIMESTAMP}`;
    const signature = computeWebhookSignature({ ...signed, timestamp }, secret.clientSecret);
    expect(reasonOf({ timestamp, signature })).toBe("valid");
    expect(couldBeWebhookRequest({ timestamp, signature }, { now: secret.now })).toBe(true);
  });
});

describe("computeWebhookSignature", () => {
  test("is the signature verifyWebhookSignature accepts", () => {
    expect(computeWebhookSignature({ ...signed, timestamp: TIMESTAMP }, secret.clientSecret)).toBe(
      signed.signature as string,
    );
  });
});

describe("plain http", () => {
  const local = {
    url: "http://localhost:4000/hooks?x=a%3Ab",
    body: "{}",
    signature: "FqAbjpDHO8k+IYnELsCqIZ1zT8djjOYt3acS1HIJYJE=",
  };
  const check = (shouldAllowHttp?: boolean) => {
    const result = verifyWebhookSignature(
      { ...signed, ...local },
      { ...secret, ...(shouldAllowHttp === undefined ? {} : { shouldAllowHttp }) },
    );
    return result.valid ? "valid" : result.reason;
  };

  test("is refused by default and accepted when the caller signs the address it configured", () => {
    expect(check()).toBe("url_not_https");
    expect(check(false)).toBe("url_not_https");
    expect(check(true)).toBe("valid");
  });

  test("still needs the right signature", () => {
    const result = verifyWebhookSignature(
      { ...signed, ...local, body: "{ }" },
      { ...secret, shouldAllowHttp: true },
    );
    expect(result).toEqual({ valid: false, reason: "bad_signature" });
  });
});

describe("couldBeWebhookRequest", () => {
  const now = secret.now;
  const shape = signed.signature as string;
  const could = (
    request: { timestamp?: string | null | undefined; signature?: string | null | undefined },
    at = now,
  ) =>
    couldBeWebhookRequest(
      { timestamp: signed.timestamp, signature: shape, ...request },
      { now: at },
    );

  test("needs a SHA-256 in base64, digits for the timestamp, and at most five minutes of distance", () => {
    expect(could({})).toBe(true);
    expect(could({}, now + 300_000)).toBe(true);
    expect(could({}, now - 300_000)).toBe(true);
    expect(could({}, now + 300_001)).toBe(false);
    expect(could({}, now - 300_001)).toBe(false);
    for (const signature of [
      null,
      undefined,
      "",
      "short",
      `${shape}=`,
      shape.slice(0, -1),
      `${shape.slice(0, -2)}-=`,
    ])
      expect(could({ signature })).toBe(false);
    for (const timestamp of [null, undefined, "", "soon", "-1", "1.5", " 1800000000000"])
      expect(could({ timestamp })).toBe(false);
  });

  test("reads no secret and defaults now to the clock", () => {
    expect(couldBeWebhookRequest({ timestamp: String(Date.now()), signature: shape }, {})).toBe(
      true,
    );
    expect(couldBeWebhookRequest({ timestamp: "1", signature: shape }, {})).toBe(false);
  });

  test("verifyWebhookSignature refuses a signature of another shape, whatever the secret", () => {
    expect(reasonOf({ signature: shape.slice(0, -1) })).toBe("bad_signature");
    const odd = { ...signed, signature: `${shape.slice(0, 42)}-=` };
    expect(verifyWebhookSignature(odd, secret)).toEqual({ valid: false, reason: "bad_signature" });
  });
});
