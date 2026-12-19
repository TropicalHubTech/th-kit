// Verifying a request Slack sent over HTTP (the alternative to Socket Mode), per docs.slack.dev "Verifying requests from Slack":
// HMAC-SHA256 of `v0:<timestamp>:<raw body>` with the signing secret, hex, prefixed `v0=`, for requests at most five minutes old.
import { createHmac, timingSafeEqual } from "node:crypto";

export const SLACK_SIGNATURE_TOLERANCE_S = 5 * 60;

export interface SlackRequestToVerify {
  /** The raw body exactly as received: parsing and serializing it again changes the signature. */
  body: string;
  /** `X-Slack-Signature`. */
  signature: string | null | undefined;
  /** `X-Slack-Request-Timestamp`, in seconds. */
  timestamp: string | null | undefined;
}

export type SlackRequestVerification =
  | { valid: true }
  | {
      valid: false;
      reason:
        | "missing_secret"
        | "missing_signature"
        | "missing_timestamp"
        | "stale_timestamp"
        | "bad_signature";
    };

/**
 * What `slack.verifyRequest` answers: the app whose own signing secret confirmed the request travels with the payload, so what is
 * accepted afterwards is accepted for that app and no other.
 */
export type VerifiedSlackRequest =
  | { valid: true; appId: string; payload: unknown }
  | {
      valid: false;
      reason:
        | Exclude<SlackRequestVerification, { valid: true }>["reason"]
        | "unknown_app"
        | "bad_body"
        | "wrong_app";
    };

/** The `X-Slack-Signature` value of a request. For a test or a fake that signs what it sends. */
export function computeSlackSignature(
  request: Pick<SlackRequestToVerify, "body"> & { timestamp: string },
  signingSecret: string,
): string {
  if (signingSecret === "") throw new Error("the signing secret is empty");
  return `v0=${createHmac("sha256", signingSecret).update(`v0:${request.timestamp}:${request.body}`).digest("hex")}`;
}

export function verifySlackRequest(
  request: SlackRequestToVerify,
  signingSecret: string,
  options: { now?: () => number } = {},
): SlackRequestVerification {
  // An empty secret signs anything for anybody: it is a setting that did not arrive, never a valid key.
  if (typeof signingSecret !== "string" || signingSecret === "")
    return { valid: false, reason: "missing_secret" };
  if (!request.signature) return { valid: false, reason: "missing_signature" };
  if (!request.timestamp || !/^\d{1,12}$/.test(request.timestamp))
    return { valid: false, reason: "missing_timestamp" };
  const seconds = Math.floor((options.now ?? Date.now)() / 1000);
  if (Math.abs(seconds - Number(request.timestamp)) > SLACK_SIGNATURE_TOLERANCE_S)
    return { valid: false, reason: "stale_timestamp" };
  const expected = Buffer.from(
    computeSlackSignature({ body: request.body, timestamp: request.timestamp }, signingSecret),
  );
  const given = Buffer.from(request.signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given))
    return { valid: false, reason: "bad_signature" };
  return { valid: true };
}

/** The challenge to answer with when Slack verifies the request URL (`url_verification`), or null for any other payload. */
export function urlVerificationChallenge(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const { type, challenge } = payload as { type?: unknown; challenge?: unknown };
  return type === "url_verification" && typeof challenge === "string" ? challenge : null;
}
