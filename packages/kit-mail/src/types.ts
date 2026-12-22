/** One message ready for the wire. Providers only transport it; rendering and recipient rules happen before. */
export interface MailMessage {
  /** One address or several. `"Name <a@b>"` is accepted. */
  to: string | readonly string[];
  /** `"Name <a@b>"` or a bare address. */
  from: string;
  subject: string;
  html: string;
  /** The plain-text twin. Required: a mail without it is flagged by filters and unreadable in some clients. */
  text: string;
  replyTo?: string | undefined;
  /** Extra headers, such as List-Unsubscribe. */
  headers?: Record<string, string> | undefined;
  /** Free labels for the provider's dashboards (`{ template: "welcome" }`). Letters, digits, dash and underscore. */
  tags?: Record<string, string> | undefined;
  attachments?:
    | readonly { filename: string; contentType: string; content: Uint8Array }[]
    | undefined;
  /** Same key = same message: the provider dedupes retries, so a crash between "sent" and "marked done" never sends twice. */
  idempotencyKey?: string | undefined;
  /** Where the message came from, for providers that send a template kept on their side (HubSpot) instead of the rendered html. */
  template?:
    | {
        key: string;
        props: Readonly<Record<string, unknown>>;
        /** The recipient's personal unsubscribe link, set for opt-out templates only. */
        unsubscribeUrl?: string | undefined;
      }
    | undefined;
}

export interface SendResult {
  /** The provider's message id, when it gives one. */
  id: string | null;
  provider: string;
}

export interface MailProvider {
  readonly name: string;
  send(message: MailMessage): Promise<SendResult>;
  /** Optional boot check: throws when the provider cannot send one of these template keys. `createMailer` calls it. */
  assertTemplates?(keys: readonly string[]): void;
}

export type MailDeliveryErrorKind = "retryable" | "permanent";

/**
 * Delivery failure, typed for the worker: `retryable` (network, rate limit, provider 5xx) is worth another attempt; `permanent`
 * (rejected address, invalid key, malformed message) never will be. The message carries a code and the status, never the
 * provider's body, which can echo the address.
 */
export class MailDeliveryError extends Error {
  readonly kind: MailDeliveryErrorKind;
  readonly retryable: boolean;
  readonly retryAfterMs: number | null;
  readonly status: number | null;
  constructor(
    message: string,
    options: {
      retryable: boolean;
      retryAfterMs?: number | null;
      status?: number | null;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options.cause });
    this.name = "MailDeliveryError";
    this.retryable = options.retryable;
    this.kind = options.retryable ? "retryable" : "permanent";
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.status = options.status ?? null;
  }
}

/** HTTP status to retry decision, shared by HTTP providers. */
export function classifyHttpStatus(status: number): { retryable: boolean } {
  // 408 timeout, 409 (idempotent request still in flight), 425 too early, 429 rate limit, 5xx provider trouble.
  return {
    retryable:
      status === 408 || status === 409 || status === 425 || status === 429 || status >= 500,
  };
}

/** "120" (seconds) or an HTTP date to milliseconds, capped so a hostile header cannot park a job for days. */
export function parseRetryAfter(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  if (!Number.isFinite(ms) || ms < 0) return null;
  return Math.min(ms, 60 * 60 * 1000);
}

export const recipientsOf = (message: Pick<MailMessage, "to">): string[] =>
  typeof message.to === "string" ? [message.to] : [...message.to];

/** The bare address inside `"Name <a@b>"`. */
export function bareAddress(address: string): string {
  return /<([^>]+)>/.exec(address)?.[1] ?? address.trim();
}

/**
 * `"Name <A@B>"` or `"A@B"` as `{ address, recipient }`: the address in small letters, to compare by, and the recipient rebuilt around
 * it. What follows the brackets is dropped: `"x <a@b>, c@d"` is one recipient, never two.
 */
export function normalizeRecipient(raw: string): { address: string; recipient: string } {
  const address = bareAddress(raw).trim().toLowerCase();
  const name = /^([^<]*)<[^>]+>/
    .exec(raw)?.[1]
    ?.replace(/\p{Cc}+/gu, " ")
    .trim();
  return { address, recipient: name ? `${name} <${address}>` : address };
}

/** A deliberately small check (one `@`, a dot in the domain, no spaces or angle brackets): the provider has the final say. */
export function isPlausibleAddress(address: string): boolean {
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(bareAddress(address));
}
