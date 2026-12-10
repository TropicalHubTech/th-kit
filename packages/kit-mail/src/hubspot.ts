import { createHash, randomUUID } from "node:crypto";
import { MailDeclarationError } from "./template.ts";
import {
  bareAddress,
  classifyHttpStatus,
  MailDeliveryError,
  parseRetryAfter,
  recipientsOf,
  type MailMessage,
  type MailProvider,
  type SendResult,
} from "./types.ts";

export interface HubspotTransactionalOptions {
  /** Private app token with the `transactional-email` scope. */
  accessToken: string;
  /** Template key to the content id of its published transactional email in HubSpot (layout lives in HubSpot). */
  emailIds?: Record<string, number>;
  /** One transactional email that prints `{{ custom.subject }}`, `{{ custom.html }}` and `{{ custom.text }}`: the kit keeps the layout. */
  envelopeEmailId?: number;
  /** Default `https://api.hubapi.com`. Tests point it at a local server. */
  baseUrl?: string;
  /** Dated API version of the single-send route. Default `2026-09`. */
  apiVersion?: string;
  /** Folded into every `sendId` (an environment name, say). HubSpot's dedupe is permanent per portal, so environments that share a portal need distinct namespaces. */
  sendIdNamespace?: string;
  /** Do not send the From header: HubSpot uses the sender configured in the email. Default false. */
  omitFrom?: boolean;
  /** Injected in tests. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

const isEmailId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0;

// What to do about each status, so the error says the fix. The response body is never read for the message: it can echo the address.
const HINTS: Record<number, string> = {
  400: "check the emailId is a published transactional email and the address is valid",
  401: "the access token is invalid or expired",
  404: "the emailId does not exist in this portal",
};
const SCOPE_HINT =
  "MISSING_SCOPES: add the transactional-email scope to the private app and confirm the portal has the transactional email add-on";

/** A stable UUID per message and recipient: HubSpot sends at most one email per sendId, so a retry after a lost answer never doubles. */
function sendIdFor(namespace: string, idempotencyKey: string | undefined, address: string): string {
  if (!idempotencyKey) return randomUUID();
  const hex = createHash("sha256")
    .update(`${namespace}\n${idempotencyKey}\n${address}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function permanent(message: string): MailDeliveryError {
  return new MailDeliveryError(message, { retryable: false });
}

/** HubSpot custom properties are flat: strings and numbers. Anything else is refused instead of being mangled. */
function customPropertiesOf(
  props: Readonly<Record<string, unknown>>,
): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" || typeof value === "number") out[name] = value;
    else if (typeof value === "boolean") out[name] = String(value);
    else if (value instanceof Date) out[name] = value.toISOString();
    else
      throw permanent(
        `hubspot_prop_not_flat: prop "${name}" is not a string, number, boolean or Date. Custom properties are flat: pass a string (build lists as HTML).`,
      );
  }
  return out;
}

/**
 * HubSpot transactional single-send through `fetch`: no SDK. Swap it for `createResendProvider` in `createMailer` and nothing
 * else changes. With `emailIds` each template maps to a transactional email built in HubSpot and its props become custom
 * properties; with `envelopeEmailId` the kit's rendered subject, html and text travel as custom properties of one email.
 */
export function createHubspotTransactionalProvider(
  options: HubspotTransactionalOptions,
): MailProvider {
  const where = "createHubspotTransactionalProvider";
  if (!options.accessToken)
    throw new MailDeclarationError(
      `${where}: accessToken is missing. Use a private app token with the transactional-email scope.`,
    );
  const emailIds = options.emailIds ?? {};
  for (const [key, id] of Object.entries(emailIds))
    if (!isEmailId(id))
      throw new MailDeclarationError(
        `${where}: emailIds.${key} must be the numeric content id of a transactional email (the number in the HubSpot editor URL).`,
      );
  if (options.envelopeEmailId !== undefined && !isEmailId(options.envelopeEmailId))
    throw new MailDeclarationError(`${where}: envelopeEmailId must be a numeric content id.`);
  if (Object.keys(emailIds).length === 0 && options.envelopeEmailId === undefined)
    throw new MailDeclarationError(
      `${where}: give emailIds ({ templateKey: emailId }) or envelopeEmailId, or there is nothing to send.`,
    );
  const url = `${(options.baseUrl ?? "https://api.hubapi.com").replace(/\/+$/, "")}/marketing/transactional/${options.apiVersion ?? "2026-09"}/single-email/send`;
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;

  async function sendOne(
    emailId: number,
    to: string,
    message: MailMessage,
    customProperties: Record<string, string | number>,
  ): Promise<string | null> {
    let response: Response;
    try {
      response = await doFetch(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.accessToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          emailId,
          message: {
            to,
            ...(options.omitFrom ? {} : { from: message.from }),
            cc: [],
            bcc: [],
            replyTo: message.replyTo ? [message.replyTo] : [],
            sendId: sendIdFor(
              options.sendIdNamespace ?? "",
              message.idempotencyKey,
              to.toLowerCase(),
            ),
          },
          // Never personal data: contact properties are written to the HubSpot contact.
          contactProperties: {},
          customProperties,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new MailDeliveryError("mail_provider_unreachable", { retryable: true, cause: error });
    }
    if (response.ok) {
      const parsed = (await response.json().catch(() => null)) as { statusId?: unknown } | null;
      return typeof parsed?.statusId === "string" ? parsed.statusId : null;
    }
    // Only the error category is read (a fixed code); the message and context can echo the address.
    const category =
      response.status === 403
        ? ((await response.json().catch(() => null)) as { category?: unknown } | null)?.category
        : undefined;
    const hint = category === "MISSING_SCOPES" ? SCOPE_HINT : HINTS[response.status];
    throw new MailDeliveryError(`mail_provider_http_${response.status}${hint ? `: ${hint}` : ""}`, {
      retryable: classifyHttpStatus(response.status).retryable,
      status: response.status,
      retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
    });
  }

  return {
    name: "hubspot-transactional",
    assertTemplates(keys) {
      if (options.envelopeEmailId !== undefined) return;
      const missing = keys.filter((key) => emailIds[key] === undefined);
      if (missing.length > 0)
        throw new MailDeclarationError(
          `${where}: no emailId for template ${missing.map((key) => `"${key}"`).join(", ")}. Add emailIds: { ${missing[0]}: <id> } or set envelopeEmailId.`,
        );
    },
    async send(message: MailMessage): Promise<SendResult> {
      if (message.attachments?.length)
        throw permanent(
          "hubspot_attachments_unsupported: single-send takes no attachments. Send a link in the props or use another provider.",
        );
      const key = message.template?.key;
      const mapped = key === undefined ? undefined : emailIds[key];
      let emailId: number;
      let customProperties: Record<string, string | number>;
      if (mapped !== undefined && message.template) {
        emailId = mapped;
        customProperties = customPropertiesOf(message.template.props);
        // Reserved name: the personal unsubscribe link of an opt-out mail, for the HubSpot template to print.
        if (message.template.unsubscribeUrl)
          customProperties.unsubscribe_url = message.template.unsubscribeUrl;
      } else if (options.envelopeEmailId !== undefined) {
        emailId = options.envelopeEmailId;
        customProperties = { subject: message.subject, html: message.html, text: message.text };
      } else
        throw permanent(
          `hubspot_email_id_missing: no emailId for template "${key ?? "(none)"}". Add emailIds: { ${key ?? "templateKey"}: <id> } or set envelopeEmailId.`,
        );
      const ids: string[] = [];
      // One email per recipient (the single-send takes one `to`); a retry repeats each sendId, so HubSpot drops what already went.
      for (const address of recipientsOf(message)) {
        const statusId = await sendOne(emailId, bareAddress(address), message, customProperties);
        if (statusId) ids.push(statusId);
      }
      return { id: ids.length > 0 ? ids.join(",") : null, provider: "hubspot-transactional" };
    },
  };
}
