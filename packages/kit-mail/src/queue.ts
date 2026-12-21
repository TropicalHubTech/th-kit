// The mailer: mail as a kit-queue job. The caller enqueues "template + props + recipient"; the worker renders, applies the
// rules every mail obeys (unusable addresses, suppression, unsubscribe headers) and sends through the provider.
import {
  defineJob,
  enqueue,
  PermanentJobError,
  RetryLaterError,
  type BackoffPolicy,
  type EnqueueResult,
  type JobDefinition,
  type JobOutcome,
  type QueueStore,
} from "@tropicalhub/kit-queue";
import {
  createMailRegistry,
  MailDeclarationError,
  MailDeliveryError,
  isPlausibleAddress,
  NO_SUPPRESSIONS,
  unsubscribeHeaders,
  type MailProvider,
  type MailRegistry,
  type MailTemplate,
  type SuppressionList,
} from "./index.ts";
import { normalizeRecipient } from "./types.ts";

export interface MailPayload {
  template: string;
  /** One or more recipients. Opt-out templates take exactly one (the unsubscribe link is personal). */
  to: string[];
  props: Record<string, unknown>;
  tags?: Record<string, string>;
  /** Files to attach. Content is base64 so the payload stays JSON (use `attachments` of `SendMailInput` to pass bytes). */
  attachments?: { filename: string; contentType: string; contentBase64: string }[];
}

export type MailResult =
  | { status: "sent"; id: string | null; provider: string }
  | { status: "skipped"; reason: "no_deliverable_recipient" | "suppressed" };

export interface MailerOptions {
  provider: MailProvider;
  from: string;
  replyTo?: string;
  templates: readonly MailTemplate<never>[];
  suppression?: SuppressionList;
  /** Builds the personal unsubscribe link of one recipient. Required when any template is `optOut`. */
  unsubscribeUrl?: (context: {
    address: string;
    template: string;
    category: string;
  }) => string | Promise<string>;
  /** Accept an http unsubscribe link (local development and E2E only). Default false: production links must be https. */
  allowInsecureUnsubscribe?: boolean;
  /** Default `mail`: its own claim loop and pool, so a slow provider never delays other jobs. */
  queue?: string;
  /** Default `mail.send`. */
  kind?: string;
  /** Default 5. Safe to repeat: the provider dedupes by the idempotency key, which is stable across attempts. */
  attempts?: number;
  backoff?: BackoffPolicy;
  timeoutMs?: number;
  /** Typed outcome of every mail job (sent or skipped, retrying, dead), after the state was stored. */
  onOutcome?: (outcome: JobOutcome<MailPayload, MailResult>) => void | Promise<void>;
}

export interface SendMailInput {
  template: string;
  to: string | readonly string[];
  props: Record<string, unknown>;
  tags?: Record<string, string>;
  /** Files to attach, as bytes. */
  attachments?: readonly { filename: string; contentType: string; content: Uint8Array }[];
  /** Same key on the queue never enqueues twice. The provider's own idempotency key is always `<kind>:<job id>`. */
  idempotencyKey?: string;
  runAt?: Date;
}

export interface Mailer {
  /** Pass to `createWorker({ jobs: [mailer.job] })` and list `queues: { mail: n }`. */
  readonly job: JobDefinition<MailPayload, MailResult>;
  readonly registry: MailRegistry;
  /** Validates template and props now (a caller bug fails here, not in the worker), then queues the mail. */
  enqueue(store: QueueStore, input: SendMailInput): Promise<EnqueueResult>;
  /** The delivery the worker runs, without a queue: for tests and scripts. */
  deliver(payload: MailPayload, idempotencyKey: string): Promise<MailResult>;
}

const TAG_VALUE = /[^A-Za-z0-9_-]/g;

function parsePayload(value: unknown): MailPayload {
  const input = value as Partial<MailPayload> | null;
  if (
    !input ||
    typeof input.template !== "string" ||
    !Array.isArray(input.to) ||
    input.to.length === 0 ||
    !input.props ||
    typeof input.props !== "object"
  )
    throw new Error("a mail payload needs template, a non-empty to list and props");
  return input as MailPayload;
}

export function createMailer(options: MailerOptions): Mailer {
  const registry = createMailRegistry(options.templates);
  const suppression = options.suppression ?? NO_SUPPRESSIONS;
  options.provider.assertTemplates?.(registry.keys());
  for (const key of registry.keys()) {
    if (registry.get(key)?.optOut && !options.unsubscribeUrl)
      throw new MailDeclarationError(
        `Template "${key}" is optOut but createMailer has no unsubscribeUrl. Pass unsubscribeUrl: ({ address, category }) => link (see createUnsubscribeSigner).`,
      );
  }

  async function deliver(payload: MailPayload, idempotencyKey: string): Promise<MailResult> {
    const template = registry.get(payload.template);
    if (!template) throw new PermanentJobError(`unknown_template: ${payload.template}`);
    const seen = new Set<string>();
    let recipients: { address: string; recipient: string }[] = [];
    for (const raw of payload.to) {
      const { address, recipient } = normalizeRecipient(raw);
      const domain = address.split("@")[1] ?? "";
      // Addresses on the reserved ".invalid" domain (RFC 2606) are what erased accounts are anonymised to: nothing may leave.
      if (seen.has(address) || !isPlausibleAddress(address) || domain.endsWith(".invalid"))
        continue;
      seen.add(address);
      recipients.push({ address, recipient });
    }
    if (recipients.length === 0) return { status: "skipped", reason: "no_deliverable_recipient" };
    if (template.optOut) {
      const kept: typeof recipients = [];
      for (const entry of recipients)
        if (
          !(await suppression.isSuppressed(entry.address, {
            template: template.key,
            category: template.category,
          }))
        )
          kept.push(entry);
      if (kept.length === 0) return { status: "skipped", reason: "suppressed" };
      recipients = kept;
    }
    const first = recipients[0] as (typeof recipients)[number];
    const unsubscribeUrl = template.optOut
      ? await (options.unsubscribeUrl as NonNullable<MailerOptions["unsubscribeUrl"]>)({
          address: first.address,
          template: template.key,
          category: template.category,
        })
      : undefined;
    const headers = unsubscribeUrl
      ? unsubscribeHeaders(unsubscribeUrl, {
          allowInsecure: options.allowInsecureUnsubscribe === true,
        })
      : undefined;
    let rendered: ReturnType<MailTemplate["render"]>;
    try {
      rendered = template.render(payload.props, unsubscribeUrl ? { unsubscribeUrl } : {});
    } catch (error) {
      // Rendering is deterministic: trying again gives the same failure.
      throw new PermanentJobError(
        `template_failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const tags = {
      template: template.key.replace(TAG_VALUE, "_"),
      category: template.category.replace(TAG_VALUE, "_"),
      ...payload.tags,
    };
    try {
      const result = await options.provider.send({
        from: options.from,
        to: (template.optOut ? [first] : recipients).map(({ recipient }) => recipient),
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        replyTo: options.replyTo,
        headers,
        tags,
        ...(payload.attachments?.length
          ? {
              attachments: payload.attachments.map((file) => ({
                filename: file.filename,
                contentType: file.contentType,
                content: new Uint8Array(Buffer.from(file.contentBase64, "base64")),
              })),
            }
          : {}),
        idempotencyKey,
        template: {
          key: template.key,
          props: payload.props,
          ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
        },
      });
      return { status: "sent", id: result.id, provider: result.provider };
    } catch (error) {
      if (!(error instanceof MailDeliveryError)) throw error;
      if (!error.retryable) throw new PermanentJobError(error.message, { cause: error });
      if (error.retryAfterMs !== null)
        throw new RetryLaterError(error.message, error.retryAfterMs, { cause: error });
      throw error;
    }
  }

  const job = defineJob<MailPayload, MailResult>({
    kind: options.kind ?? "mail.send",
    queue: options.queue ?? "mail",
    schema: parsePayload,
    attempts: options.attempts ?? 5,
    ...(options.backoff ? { backoff: options.backoff } : {}),
    timeoutMs: options.timeoutMs ?? 30_000,
    // The props can hold a login code or a reset link: once the mail is sent (or has failed for good) nothing of it is kept.
    sensitivePayload: true,
    handler: ({ payload, job: record }) => deliver(payload, `${record.kind}:${record.id}`),
    ...(options.onOutcome ? { onOutcome: options.onOutcome } : {}),
  });

  return {
    job,
    registry,
    deliver,
    async enqueue(store, input) {
      const template = registry.get(input.template);
      if (!template)
        throw new MailDeclarationError(
          `Unknown template "${input.template}". Declared: ${registry.keys().join(", ") || "none"}.`,
        );
      template.assertProps(input.props);
      const to = typeof input.to === "string" ? [input.to] : [...input.to];
      if (to.length === 0)
        throw new MailDeclarationError(
          `Template "${input.template}": at least one recipient is required.`,
        );
      if (template.optOut && to.length !== 1)
        throw new MailDeclarationError(
          `Template "${input.template}" is optOut: the unsubscribe link is personal, so enqueue one mail per recipient.`,
        );
      return enqueue(
        store,
        job,
        {
          template: input.template,
          to,
          props: input.props,
          ...(input.tags ? { tags: input.tags } : {}),
          ...(input.attachments?.length
            ? {
                attachments: input.attachments.map((file) => ({
                  filename: file.filename,
                  contentType: file.contentType,
                  contentBase64: Buffer.from(file.content).toString("base64"),
                })),
              }
            : {}),
        },
        {
          ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
          ...(input.runAt ? { runAt: input.runAt } : {}),
        },
      );
    },
  };
}
