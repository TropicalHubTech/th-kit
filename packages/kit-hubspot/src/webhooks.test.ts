import { describe, expect, test } from "bun:test";
import { verifyWebhookSignature, type WebhookRequest } from "./webhooks.ts";

// Signature computed with `openssl dgst -sha256 -hmac`, over the URL with %3A %2F %40 of the query decoded.
const signed: WebhookRequest = {
  method: "POST",
  url: "https://hooks.example.com/hubspot/events?source=a%3Ab%2Fc%40d#ignored",
  body: '{"eventId":1}',
  timestamp: "1800000000000",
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

  test("decodes only the uppercase escapes, as HubSpot's reference code does", () => {
    // Signed with openssl over the URL exactly as written.
    const lowercase = {
      url: "https://hooks.example.com/h?u=a%2fb",
      body: "{}",
      signature: "N8Hxy2XJw/qEi/rPQD6GYSZILaxAECDcak6x4IE6aJA=",
    };
    expect(reasonOf(lowercase)).toBe("valid");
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
