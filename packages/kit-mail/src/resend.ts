import {
  classifyHttpStatus,
  MailDeliveryError,
  parseRetryAfter,
  recipientsOf,
  type MailMessage,
  type MailProvider,
  type SendResult,
} from "./types.ts";

export interface ResendOptions {
  apiKey: string;
  /** Any Resend-compatible API. Default `https://api.resend.com`. */
  baseUrl?: string;
  /** Injected in tests. */
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Resend (and any Resend-compatible API) through `fetch`: no SDK. */
export function createResendProvider(options: ResendOptions): MailProvider {
  const baseUrl = (options.baseUrl ?? "https://api.resend.com").replace(/\/+$/, "");
  const doFetch = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  return {
    name: "resend",
    async send(message: MailMessage): Promise<SendResult> {
      const body = {
        from: message.from,
        to: recipientsOf(message),
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.replyTo ? { reply_to: message.replyTo } : {}),
        ...(message.headers ? { headers: message.headers } : {}),
        ...(message.tags
          ? { tags: Object.entries(message.tags).map(([name, value]) => ({ name, value })) }
          : {}),
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((file) => ({
                filename: file.filename,
                content: Buffer.from(file.content).toString("base64"),
              })),
            }
          : {}),
      };
      let response: Response;
      try {
        response = await doFetch(`${baseUrl}/emails`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
            ...(message.idempotencyKey ? { "idempotency-key": message.idempotencyKey } : {}),
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        // DNS, connection reset, timeout: nothing says the provider rejected it, so try again later.
        throw new MailDeliveryError("mail_provider_unreachable", { retryable: true, cause: error });
      }
      if (response.ok) {
        const parsed = (await response.json().catch(() => null)) as { id?: unknown } | null;
        return { id: typeof parsed?.id === "string" ? parsed.id : null, provider: "resend" };
      }
      // The provider's error body can echo the address; only the status goes into the message and the logs.
      throw new MailDeliveryError(`mail_provider_http_${response.status}`, {
        retryable: classifyHttpStatus(response.status).retryable,
        status: response.status,
        retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
      });
    },
  };
}
