import { afterEach, describe, expect, test } from "bun:test";
import { createFakeClock, createMemoryQueue, createWorker } from "@tropicalhub/kit-queue";
import {
  createHubspotTransactionalProvider,
  createMemorySuppressionList,
  createResendProvider,
  defineMailTemplate,
  mailLayout,
  MailDeclarationError,
  MailDeliveryError,
  type MailMessage,
  type MailProvider,
} from "./index.ts";
import { createMailer } from "./queue.ts";

interface Seen {
  path: string;
  headers: Headers;
  body: Record<string, any>;
}

/** A local stand-in for both APIs: records every request and answers from a script of statuses (default 200). */
function startFakeApi() {
  const seen: Seen[] = [];
  const script: { status: number; headers?: Record<string, string>; body?: unknown }[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      seen.push({
        path,
        headers: request.headers,
        body: (await request.json().catch(() => ({}))) as Record<string, any>,
      });
      const next = script.shift();
      if (next && next.status >= 400)
        return Response.json(
          next.body ?? { category: "ERROR", message: "buyer@example.com is not allowed" },
          { status: next.status, ...(next.headers ? { headers: next.headers } : {}) },
        );
      return Response.json(
        path === "/emails" ? { id: "re_1" } : { statusId: `st_${seen.length}`, status: "PENDING" },
      );
    },
  });
  return {
    seen,
    script,
    baseUrl: `http://127.0.0.1:${server.port}`,
    stop: () => server.stop(true),
  };
}

const servers: { stop: () => void }[] = [];
const startApi = () => {
  const api = startFakeApi();
  servers.push(api);
  return api;
};
afterEach(() => {
  for (const server of servers.splice(0)) server.stop();
});

const message: MailMessage = {
  from: "Shop <noreply@example.com>",
  to: ["buyer@example.com"],
  subject: "Receipt A-1",
  html: "<p>Order A-1 &amp; more</p>",
  text: "Order A-1",
  replyTo: "help@example.com",
  idempotencyKey: "job-42",
  tags: { template: "receipt" },
  template: {
    key: "receipt",
    props: { orderNumber: "A-1", amount: 12.5, vip: true, link: "https://x.test/r" },
  },
};

const hubspot = (
  baseUrl: string,
  extra: Partial<Parameters<typeof createHubspotTransactionalProvider>[0]> = {},
) =>
  createHubspotTransactionalProvider({
    accessToken: "pat-secret",
    emailIds: { receipt: 111 },
    baseUrl,
    ...extra,
  });

describe("hubspot transactional protocol", () => {
  test("posts the exact single-send body, with the token, a stable sendId and no contact data", async () => {
    const api = startApi();
    const result = await hubspot(api.baseUrl).send(message);
    expect(result).toEqual({ id: "st_1", provider: "hubspot-transactional" });
    const request = api.seen[0] as Seen;
    expect(request.path).toBe("/marketing/transactional/2026-09/single-email/send");
    expect(request.headers.get("authorization")).toBe("Bearer pat-secret");
    expect(request.headers.get("content-type")).toBe("application/json");
    const { sendId, ...rest } = request.body.message;
    expect(request.body).toEqual({
      emailId: 111,
      message: {
        to: "buyer@example.com",
        from: "Shop <noreply@example.com>",
        cc: [],
        bcc: [],
        replyTo: ["help@example.com"],
        sendId,
      },
      contactProperties: {},
      customProperties: { orderNumber: "A-1", amount: 12.5, vip: "true", link: "https://x.test/r" },
    });
    expect(rest.to).toBe("buyer@example.com");
    expect(sendId).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    await hubspot(api.baseUrl).send(message);
    expect(api.seen[1]?.body.message.sendId).toBe(sendId);
    await hubspot(api.baseUrl).send({ ...message, idempotencyKey: undefined });
    await hubspot(api.baseUrl).send({ ...message, idempotencyKey: undefined });
    expect(api.seen[2]?.body.message.sendId).not.toBe(api.seen[3]?.body.message.sendId);
    // The same key in another environment sharing the portal must not be deduped against this one.
    await hubspot(api.baseUrl, { sendIdNamespace: "staging" }).send(message);
    expect(api.seen[4]?.body.message.sendId).not.toBe(sendId);
  });

  test("apiVersion and omitFrom are honoured", async () => {
    const api = startApi();
    await hubspot(api.baseUrl, { apiVersion: "2026-03", omitFrom: true }).send(message);
    expect(api.seen[0]?.path).toBe("/marketing/transactional/2026-03/single-email/send");
    expect(api.seen[0]?.body.message.from).toBeUndefined();
  });

  test("several recipients are one email each, with their own sendId", async () => {
    const api = startApi();
    const result = await hubspot(api.baseUrl).send({
      ...message,
      to: ["a@example.com", "B <b@example.com>"],
    });
    expect(api.seen.map((request) => request.body.message.to)).toEqual([
      "a@example.com",
      "b@example.com",
    ]);
    expect(new Set(api.seen.map((request) => request.body.message.sendId)).size).toBe(2);
    expect(result.id).toBe("st_1,st_2");
  });

  test("an opt-out mail hands its personal unsubscribe link to the template", async () => {
    const api = startApi();
    await hubspot(api.baseUrl).send({
      ...message,
      template: {
        key: "receipt",
        props: { orderNumber: "A-1" },
        unsubscribeUrl: "https://x.test/u?t=1",
      },
    });
    expect(api.seen[0]?.body.customProperties).toEqual({
      orderNumber: "A-1",
      unsubscribe_url: "https://x.test/u?t=1",
    });
  });

  test("envelope mode sends the kit's rendered subject, html and text to the one email", async () => {
    const api = startApi();
    await createHubspotTransactionalProvider({
      accessToken: "t",
      envelopeEmailId: 999,
      baseUrl: api.baseUrl,
    }).send(message);
    expect(api.seen[0]?.body).toMatchObject({
      emailId: 999,
      customProperties: {
        subject: "Receipt A-1",
        html: "<p>Order A-1 &amp; more</p>",
        text: "Order A-1",
      },
    });
    // A mapped template wins over the envelope.
    await hubspot(api.baseUrl, { envelopeEmailId: 999 }).send(message);
    expect(api.seen[1]?.body.emailId).toBe(111);
  });

  test("attachments are refused for good, before anything is sent", async () => {
    const api = startApi();
    const error = (await hubspot(api.baseUrl)
      .send({
        ...message,
        attachments: [
          { filename: "a.pdf", contentType: "application/pdf", content: new Uint8Array([1]) },
        ],
      })
      .catch((caught: MailDeliveryError) => caught)) as MailDeliveryError;
    expect(error).toMatchObject({ kind: "permanent", retryable: false });
    expect(error.message).toContain("hubspot_attachments_unsupported");
    expect(api.seen.length).toBe(0);
  });

  test("a prop that is not flat is refused for good instead of being mangled", async () => {
    const api = startApi();
    const error = (await hubspot(api.baseUrl)
      .send({ ...message, template: { key: "receipt", props: { items: [1, 2] } } })
      .catch((caught: MailDeliveryError) => caught)) as MailDeliveryError;
    expect(error).toMatchObject({ kind: "permanent" });
    expect(error.message).toContain('prop "items"');
    expect(api.seen.length).toBe(0);
  });

  test("errors are typed and say the fix; the body never leaks", async () => {
    const api = startApi();
    const attempt = async (status: number, headers?: Record<string, string>, body?: unknown) => {
      api.script.push({ status, ...(headers ? { headers } : {}), ...(body ? { body } : {}) });
      return (await hubspot(api.baseUrl)
        .send(message)
        .catch((caught) => caught)) as MailDeliveryError;
    };
    expect(await attempt(429, { "retry-after": "30" })).toMatchObject({
      kind: "retryable",
      status: 429,
      retryAfterMs: 30_000,
    });
    expect(await attempt(503)).toMatchObject({ kind: "retryable", retryAfterMs: null });
    const rejected = await attempt(400);
    expect(rejected).toMatchObject({ kind: "permanent", status: 400 });
    const scopes = await attempt(403, undefined, {
      category: "MISSING_SCOPES",
      message: "buyer@example.com lacks scopes",
    });
    expect(scopes).toMatchObject({ kind: "permanent", status: 403 });
    expect(scopes.message).toContain("transactional-email scope");
    expect(await attempt(401)).toMatchObject({ kind: "permanent" });
    for (const error of [rejected, scopes])
      expect(JSON.stringify(error)).not.toContain("buyer@example.com");
    expect(scopes.message).not.toContain("buyer@example.com");
  });

  test("a network failure is retryable", async () => {
    const provider = createHubspotTransactionalProvider({
      accessToken: "t",
      emailIds: { receipt: 1 },
      fetch: (async () => {
        throw new Error("ECONNRESET");
      }) as unknown as typeof fetch,
    });
    await expect(provider.send(message)).rejects.toMatchObject({
      kind: "retryable",
      message: "mail_provider_unreachable",
    });
  });

  test("configuration errors say what to add", async () => {
    expect(() =>
      createHubspotTransactionalProvider({ accessToken: "", emailIds: { a: 1 } }),
    ).toThrow(MailDeclarationError);
    expect(() => createHubspotTransactionalProvider({ accessToken: "t" })).toThrow(/emailIds/);
    expect(() =>
      createHubspotTransactionalProvider({ accessToken: "t", emailIds: { a: 1.5 } }),
    ).toThrow(/numeric content id/);
    const provider = createHubspotTransactionalProvider({ accessToken: "t", emailIds: { a: 1 } });
    expect(() => provider.assertTemplates?.(["a", "b"])).toThrow(/no emailId for template "b"/);
    const unmapped = await provider
      .send({ ...message, template: { key: "other", props: {} } })
      .catch((caught) => caught);
    expect(unmapped).toMatchObject({ kind: "permanent" });
    expect(unmapped.message).toContain("emailIds: { other: <id> }");
    // The mailer fails at boot, not on the first send.
    expect(() => createMailer({ provider, from: "a@example.com", templates: [receipt] })).toThrow(
      /no emailId for template "receipt"/,
    );
    const withEnvelope = createHubspotTransactionalProvider({
      accessToken: "t",
      envelopeEmailId: 5,
    });
    expect(() => withEnvelope.assertTemplates?.(["anything"])).not.toThrow();
  });
});

const receipt = defineMailTemplate<{ orderNumber: string; link: string }>({
  key: "receipt",
  subject: ({ orderNumber }) => `Receipt ${orderNumber}`,
  requiredProps: ["orderNumber", "link"],
  render: ({ orderNumber, link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      blocks: [
        { type: "heading", text: orderNumber },
        { type: "button", label: "Open", url: link },
      ],
    }),
});
const promo = defineMailTemplate<{ offer: string }>({
  key: "promo",
  optOut: true,
  subject: "Offer",
  requiredProps: ["offer"],
  render: ({ offer }) =>
    mailLayout({ title: "Offer", lang: "en", blocks: [{ type: "paragraph", text: offer }] }),
});

describe("swapping the provider changes one line", () => {
  /** The app: templates, queue, suppression and calls are identical; only `provider` differs. */
  async function runApp(makeProvider: (baseUrl: string) => MailProvider) {
    const api = startApi();
    const outcomes: string[] = [];
    const clock = createFakeClock();
    const queue = createMemoryQueue({ clock });
    const suppression = createMemorySuppressionList();
    const mailer = createMailer({
      provider: makeProvider(api.baseUrl), // <- the only line that differs
      from: "Shop <noreply@example.com>",
      templates: [receipt, promo],
      suppression,
      unsubscribeUrl: ({ address }) =>
        `https://shop.example.com/u?a=${encodeURIComponent(address)}`,
      onOutcome: (outcome) =>
        void outcomes.push(outcome.status === "succeeded" ? outcome.result.status : outcome.status),
    });
    const worker = createWorker({
      driver: queue,
      jobs: [mailer.job],
      queues: { mail: 1 },
      random: () => 0.5,
    });
    suppression.add("quiet@example.com");
    const props = { orderNumber: "A-1", link: "https://shop.example.com/r/1" };
    await mailer.enqueue(queue.store, {
      template: "receipt",
      to: "buyer@example.com",
      props,
      idempotencyKey: "r:1",
    });
    await mailer.enqueue(queue.store, {
      template: "promo",
      to: "quiet@example.com",
      props: { offer: "-10%" },
    });
    api.script.push({ status: 429, headers: { "retry-after": "1" } }, { status: 200 });
    await worker.processAvailable();
    clock.advance(5_000);
    await worker.processAvailable();
    await mailer.enqueue(queue.store, {
      template: "receipt",
      to: "bad@example.com",
      props,
      idempotencyKey: "r:2",
    });
    api.script.push({ status: 422 });
    await worker.processAvailable();
    return { outcomes, requests: api.seen };
  }

  test("same template, same queue, same outcomes with Resend or HubSpot; the retry reuses its key on both", async () => {
    const withResend = await runApp((baseUrl) => createResendProvider({ apiKey: "re_k", baseUrl }));
    const withHubspot = await runApp((baseUrl) =>
      hubspot(baseUrl, { emailIds: { receipt: 111, promo: 222 } }),
    );
    expect(withHubspot.outcomes).toEqual(withResend.outcomes);
    expect(withResend.outcomes.some((entry) => entry === "skipped")).toBe(true);
    expect(withResend.outcomes.some((entry) => entry === "dead")).toBe(true);
    expect(withHubspot.requests.length).toBe(withResend.requests.length);
    // First attempt (429) and its retry carry the same dedupe key on each provider.
    expect(withResend.requests[0]?.headers.get("idempotency-key")).toBe(
      withResend.requests[1]?.headers.get("idempotency-key"),
    );
    expect(withHubspot.requests[0]?.body.message.sendId).toBe(
      withHubspot.requests[1]?.body.message.sendId,
    );
  });
});
