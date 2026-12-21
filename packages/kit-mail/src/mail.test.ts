import { describe, expect, test } from "bun:test";
import { createFakeClock, createMemoryQueue, createWorker } from "@tropicalhub/kit-queue";
import {
  createFakeMailProvider,
  createMailRegistry,
  createMemorySuppressionList,
  createUnsubscribeSigner,
  defineMailTemplate,
  escapeHtml,
  mailLayout,
  MailDeclarationError,
  MailDeliveryError,
  MailTemplateError,
  safeUrl,
  unsubscribeHeaders,
} from "./index.ts";
import { createMailer, type MailerOptions } from "./queue.ts";

const welcome = defineMailTemplate<{ name: string; link: string }>({
  key: "welcome",
  subject: ({ name }) => `Welcome, ${name}`,
  requiredProps: ["name", "link"],
  render: ({ name, link }) =>
    mailLayout({
      title: "Welcome",
      lang: "en",
      blocks: [
        { type: "heading", text: `Hi ${name}` },
        { type: "button", label: "Open", url: link },
      ],
    }),
});
const promo = defineMailTemplate<{ offer: string }>({
  key: "promo",
  category: "offers",
  optOut: true,
  subject: "An offer",
  requiredProps: ["offer"],
  render: ({ offer }) =>
    mailLayout({ title: "Offer", lang: "en", blocks: [{ type: "paragraph", text: offer }] }),
});

function setup(overrides: Partial<MailerOptions> = {}) {
  const clock = createFakeClock();
  const queue = createMemoryQueue({ clock });
  const provider = createFakeMailProvider();
  const mailer = createMailer({
    provider,
    from: "Shop <noreply@example.com>",
    templates: [welcome, promo],
    unsubscribeUrl: ({ address, category }) =>
      `https://shop.example.com/unsubscribe?a=${encodeURIComponent(address)}&c=${category}`,
    ...overrides,
  });
  const worker = createWorker({
    driver: queue,
    jobs: [mailer.job],
    queues: { mail: 2 },
    random: () => 0.5,
  });
  return { clock, queue, provider, mailer, worker, store: queue.store };
}
const props = { name: "Sam", link: "https://shop.example.com/verify?token=SECRET-TOKEN-123" };

describe("sensitive props are scrubbed after send", () => {
  test("the token reaches the provider, and nothing of it stays in the job once it is sent", async () => {
    const { mailer, provider, worker, store } = setup();
    const { id } = await mailer.enqueue(store, {
      template: "welcome",
      to: "buyer@example.com",
      props,
    });
    expect(JSON.stringify((await store.inspect(id))?.payload)).toContain("SECRET-TOKEN-123");
    await worker.processAvailable();
    expect(provider.sent[0]?.html).toContain("SECRET-TOKEN-123");
    expect(provider.sent[0]?.text).toContain("SECRET-TOKEN-123");
    const job = await store.inspect(id);
    expect(job?.status).toBe("succeeded");
    expect(job?.payload).toEqual({});
  });

  test("it is kept while a retry may still need it and wiped when the mail fails for good", async () => {
    const { mailer, provider, worker, store, clock } = setup();
    const { id } = await mailer.enqueue(store, {
      template: "welcome",
      to: "buyer@example.com",
      props,
    });
    provider.failNextWith(new MailDeliveryError("provider_down", { retryable: true }));
    await worker.processAvailable();
    expect(JSON.stringify((await store.inspect(id))?.payload)).toContain("SECRET-TOKEN-123");
    expect((await store.inspect(id))?.status).toBe("queued");
    provider.failAllWith(new MailDeliveryError("rejected", { retryable: false }));
    clock.advance(60_000);
    await worker.processAvailable();
    const job = await store.inspect(id);
    expect(job?.status).toBe("failed");
    expect(job?.payload).toEqual({});
    expect(job?.lastError).toContain("rejected");
  });
});

describe("required props", () => {
  test("a missing prop is refused at enqueue, naming every missing one, and nothing is queued", async () => {
    const { mailer, store } = setup();
    await expect(
      mailer.enqueue(store, { template: "welcome", to: "a@example.com", props: { name: "Sam" } }),
    ).rejects.toThrow(/missing required props: link/);
    await expect(
      mailer.enqueue(store, { template: "welcome", to: "a@example.com", props: {} }),
    ).rejects.toThrow(/name, link/);
    await expect(
      mailer.enqueue(store, { template: "nope", to: "a@example.com", props }),
    ).rejects.toThrow(/Unknown template "nope".*welcome, promo/);
    expect(await store.countUnhandled([])).toEqual([]);
  });

  test("render refuses missing props too, and a subject with a line break is never sent", () => {
    expect(() => welcome.render({ name: "", link: "x" })).toThrow(MailTemplateError);
    const injected = defineMailTemplate<{ name: string }>({
      key: "injected",
      subject: ({ name }) => `Hi ${name}`,
      requiredProps: ["name"],
      render: () => ({ html: "<p>x</p>", text: "x" }),
    });
    expect(() => injected.render({ name: "Sam\r\nBcc: attacker@example.com" })).toThrow(
      /line break/,
    );
    const noTwin = defineMailTemplate({
      key: "notwin",
      subject: "x",
      requiredProps: [],
      render: () => ({ html: "<p>x</p>", text: " " }),
    });
    expect(() => noTwin.render({})).toThrow(/plain-text twin/);
  });

  test("declarations fail at boot: duplicate keys, bad keys, opt-out without an unsubscribe link", () => {
    expect(() => createMailRegistry([welcome, welcome])).toThrow(/declared twice/);
    expect(() =>
      defineMailTemplate({
        key: "Bad Key",
        subject: "x",
        requiredProps: [],
        render: () => ({ html: "x", text: "x" }),
      }),
    ).toThrow(MailDeclarationError);
    expect(() =>
      defineMailTemplate({
        key: "k",
        subject: "x",
        render: () => ({ html: "x", text: "x" }),
      } as never),
    ).toThrow(/requiredProps is missing/);
    expect(() =>
      createMailer({
        provider: createFakeMailProvider(),
        from: "a@example.com",
        templates: [promo],
      }),
    ).toThrow(/optOut but createMailer has no unsubscribeUrl/);
  });
});

describe("idempotency", () => {
  test("the same key enqueues once, and a retry reuses the provider's idempotency key", async () => {
    const { mailer, provider, worker, store, clock } = setup();
    const first = await mailer.enqueue(store, {
      template: "welcome",
      to: "a@example.com",
      props,
      idempotencyKey: "welcome:user-1",
    });
    const second = await mailer.enqueue(store, {
      template: "welcome",
      to: "a@example.com",
      props,
      idempotencyKey: "welcome:user-1",
    });
    expect(second).toEqual({ id: first.id, created: false });
    provider.failNextWith(new MailDeliveryError("flaky", { retryable: true }));
    await worker.processAvailable();
    clock.advance(10_000);
    await worker.processAvailable();
    expect(provider.attempts.length).toBe(2);
    expect(new Set(provider.attempts.map((attempt) => attempt.idempotencyKey)).size).toBe(1);
    expect(provider.sent.length).toBe(1);
  });
});

describe("driver errors drive the retry decision", () => {
  test("a rate limit waits as long as the provider asked, a permanent error dies at once with attempts left", async () => {
    const { mailer, provider, worker, store, clock } = setup();
    const limited = await mailer.enqueue(store, {
      template: "welcome",
      to: "a@example.com",
      props,
    });
    provider.failNextWith(
      new MailDeliveryError("mail_provider_http_429", {
        retryable: true,
        retryAfterMs: 42_000,
        status: 429,
      }),
    );
    const start = clock.now().getTime();
    await worker.processAvailable();
    expect((await store.inspect(limited.id))?.runAt.getTime()).toBe(start + 42_000);

    const rejected = await mailer.enqueue(store, {
      template: "welcome",
      to: "b@example.com",
      props,
    });
    provider.failNextWith(
      new MailDeliveryError("mail_provider_http_422", { retryable: false, status: 422 }),
    );
    await worker.processAvailable();
    expect(await store.inspect(rejected.id)).toMatchObject({ status: "failed", attempts: 1 });
  });

  test("a typed outcome reports sent, skipped and dead after the state is stored", async () => {
    const outcomes: string[] = [];
    const { mailer, provider, worker, store } = setup({
      onOutcome: (outcome) => {
        outcomes.push(outcome.status === "succeeded" ? `${outcome.result.status}` : outcome.status);
      },
    });
    await mailer.enqueue(store, { template: "welcome", to: "a@example.com", props });
    await mailer.enqueue(store, { template: "welcome", to: "gone@erased.invalid", props });
    provider.failNextWith(new MailDeliveryError("rejected", { retryable: false }));
    await mailer.enqueue(store, { template: "welcome", to: "c@example.com", props });
    await worker.processAvailable();
    expect(outcomes.sort()).toEqual(["dead", "sent", "skipped"]);
  });
});

describe("recipients and suppression", () => {
  test("unusable and duplicate addresses are dropped, and a mail with no usable recipient is skipped, not failed", async () => {
    const { mailer, provider, worker, store } = setup();
    const { id } = await mailer.enqueue(store, {
      template: "welcome",
      to: ["Buyer@Example.com", "buyer@example.com", "not-an-address", "x@erased.invalid"],
      props,
    });
    const none = await mailer.enqueue(store, {
      template: "welcome",
      to: "x@erased.invalid",
      props,
    });
    await worker.processAvailable();
    expect(provider.sent.length).toBe(1);
    expect(provider.sent[0]?.to).toEqual(["buyer@example.com"]);
    expect((await store.inspect(id))?.status).toBe("succeeded");
    expect((await store.inspect(none.id))?.status).toBe("succeeded");
  });

  test("opt-out mail respects the suppression list and carries one-click unsubscribe headers; transactional mail ignores the list", async () => {
    const suppression = createMemorySuppressionList();
    suppression.add("quiet@example.com", "offers");
    const { mailer, provider, worker, store } = setup({ suppression });
    await mailer.enqueue(store, {
      template: "promo",
      to: "quiet@example.com",
      props: { offer: "-10%" },
    });
    await mailer.enqueue(store, {
      template: "promo",
      to: "happy@example.com",
      props: { offer: "-10%" },
    });
    await mailer.enqueue(store, { template: "welcome", to: "quiet@example.com", props });
    await worker.processAvailable();
    expect(provider.sent.map((sent) => `${sent.to}:${sent.tags?.template}`).sort()).toEqual([
      "happy@example.com:promo",
      "quiet@example.com:welcome",
    ]);
    const promoMail = provider.sent.find((sent) => sent.tags?.template === "promo");
    expect(promoMail?.headers?.["List-Unsubscribe"]).toBe(
      "<https://shop.example.com/unsubscribe?a=happy%40example.com&c=offers>",
    );
    expect(promoMail?.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(
      provider.sent.find((sent) => sent.tags?.template === "welcome")?.headers,
    ).toBeUndefined();
  });

  test("an address written with a name obeys the same rules, by the address inside it", async () => {
    const suppression = createMemorySuppressionList();
    suppression.add("quiet@example.com");
    const { mailer, provider } = setup({ suppression });
    const offer = (to: string[]) =>
      mailer.deliver({ template: "promo", to, props: { offer: "-10%" } }, crypto.randomUUID());
    expect(await offer(["Quiet <quiet@example.com>"])).toEqual({
      status: "skipped",
      reason: "suppressed",
    });
    expect(await offer(["Erased <x@erased.invalid>"])).toEqual({
      status: "skipped",
      reason: "no_deliverable_recipient",
    });
    await offer(["Buyer <Buyer@Example.com>"]);
    expect(provider.sent[0]?.headers?.["List-Unsubscribe"]).toContain("a=buyer%40example.com&");
    await mailer.deliver(
      { template: "welcome", to: ["Buyer <Buyer@Example.com>", "buyer@example.com"], props },
      "welcome-1",
    );
    expect(provider.sent.at(-1)?.to).toEqual(["Buyer <buyer@example.com>"]);
  });

  test("opt-out mail is one recipient per job, because the unsubscribe link is personal", async () => {
    const { mailer, store } = setup();
    await expect(
      mailer.enqueue(store, {
        template: "promo",
        to: ["a@example.com", "b@example.com"],
        props: { offer: "x" },
      }),
    ).rejects.toThrow(/one mail per recipient/);
  });
});

describe("unsubscribe tokens and headers", () => {
  test("a signed token round-trips and anything tampered with is refused", async () => {
    const signer = createUnsubscribeSigner("a-secret-of-sufficient-length");
    const token = await signer.create({ address: "Buyer@Example.com", category: "offers" });
    expect(await signer.verify(token)).toEqual({
      address: "buyer@example.com",
      category: "offers",
    });
    const [payload, signature] = token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ e: "victim@example.com", c: "offers" })).toString(
      "base64url",
    );
    expect(await signer.verify(`${forged}.${signature}`)).toBeNull();
    expect(await signer.verify(`${payload}.bad`)).toBeNull();
    expect(await createUnsubscribeSigner("another-secret-of-length-16").verify(token)).toBeNull();
    expect(() => createUnsubscribeSigner("short")).toThrow(/16 characters/);
  });

  test("a token minted in the fixed wire format outside the kit (a link already in an inbox) still verifies", async () => {
    const secret = "a-secret-of-sufficient-length";
    const payload = Buffer.from(JSON.stringify({ e: "old@example.com", c: "offers" })).toString(
      "base64url",
    );
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = Buffer.from(
      await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
    ).toString("base64url");
    expect(await createUnsubscribeSigner(secret).verify(`${payload}.${signature}`)).toEqual({
      address: "old@example.com",
      category: "offers",
    });
  });

  test("one-click unsubscribe needs an https link", () => {
    expect(() => unsubscribeHeaders("http://insecure.example.com/u")).toThrow(/https/);
    expect(unsubscribeHeaders("https://example.com/u")["List-Unsubscribe"]).toBe(
      "<https://example.com/u>",
    );
  });
});

describe("unsubscribe over http, per-recipient render context, attachments, secret length", () => {
  test("unsubscribeHeaders accepts http only with allowInsecure, and still refuses injection", () => {
    expect(() => unsubscribeHeaders("http://localhost:3000/u")).toThrow(/allowInsecure/);
    expect(
      unsubscribeHeaders("http://localhost:3000/u", { allowInsecure: true })["List-Unsubscribe"],
    ).toBe("<http://localhost:3000/u>");
    expect(() => unsubscribeHeaders("ftp://x/u", { allowInsecure: true })).toThrow(/http/);
    expect(() => unsubscribeHeaders("http://x/u>\r\nBcc: a", { allowInsecure: true })).toThrow();
  });

  test("createMailer with allowInsecureUnsubscribe sends an http unsubscribe link in dev", async () => {
    const { mailer, provider } = setup({
      allowInsecureUnsubscribe: true,
      unsubscribeUrl: ({ address }) => `http://localhost:3000/u?a=${address}`,
    });
    await mailer.deliver({ template: "promo", to: ["a@example.com"], props: { offer: "x" } }, "k1");
    expect(provider.sent[0]?.headers?.["List-Unsubscribe"]).toBe(
      "<http://localhost:3000/u?a=a@example.com>",
    );
  });

  test("a template renders with the unsubscribe link of its own recipient", async () => {
    const footer = defineMailTemplate<{ offer: string }>({
      key: "footer",
      optOut: true,
      subject: "Offer",
      requiredProps: ["offer"],
      render: ({ offer }, { unsubscribeUrl }) => ({
        html: `<p>${escapeHtml(offer)}</p><a href="${escapeHtml(unsubscribeUrl ?? "")}">out</a>`,
        text: `${offer} ${unsubscribeUrl ?? ""}`,
      }),
    });
    const { mailer, provider } = setup({ templates: [footer] });
    await mailer.deliver(
      { template: "footer", to: ["pat@example.com"], props: { offer: "x" } },
      "k",
    );
    const sent = provider.sent[0];
    expect(sent?.text).toContain("https://shop.example.com/unsubscribe?a=pat%40example.com");
    expect(sent?.html).toContain("a=pat%40example.com");
    expect(sent?.headers?.["List-Unsubscribe"]).toContain("pat%40example.com");
  });

  test("attachments reach the provider, also through the queue", async () => {
    const { mailer, provider, worker, store } = setup();
    const content = new Uint8Array([1, 2, 3, 255]);
    await mailer.enqueue(store, {
      template: "welcome",
      to: "a@example.com",
      props,
      attachments: [{ filename: "a.pdf", contentType: "application/pdf", content }],
    });
    await worker.processAvailable();
    const attachment = provider.sent[0]?.attachments?.[0];
    expect(attachment?.filename).toBe("a.pdf");
    expect(attachment?.contentType).toBe("application/pdf");
    expect([...(attachment?.content ?? [])]).toEqual([1, 2, 3, 255]);
  });

  test("createUnsubscribeSigner minSecretLength is configurable and the default is 16", () => {
    expect(() => createUnsubscribeSigner("0123456789")).toThrow(/16 characters/);
    expect(() => createUnsubscribeSigner("0123456789", { minSecretLength: 10 })).not.toThrow();
    expect(() => createUnsubscribeSigner("0123456789", { minSecretLength: 32 })).toThrow(
      /32 characters/,
    );
  });
});

describe("layout", () => {
  test("a link refused for not being absolute never puts its token in the error, which is stored with the job", async () => {
    const { mailer, worker, store } = setup();
    const { id } = await mailer.enqueue(store, {
      template: "welcome",
      to: "buyer@example.com",
      props: { name: "Sam", link: "undefined/reset/SECRET-TOKEN-123" },
    });
    await worker.processAvailable();
    const job = await store.inspect(id);
    expect(job).toMatchObject({ status: "failed", payload: {} });
    expect(job?.lastError).toContain("undefined/");
    expect(job?.lastError).not.toContain("SECRET-TOKEN-123");
  });

  test("user text is escaped, links are restricted to http(s) and mailto, and the plain-text twin carries the same content", () => {
    const { html, text } = mailLayout({
      title: "Hi <b>",
      lang: "en",
      preheader: "Preview",
      blocks: [
        { type: "heading", text: "Hello <script>alert(1)</script>" },
        { type: "paragraph", text: "Tom & Jerry's" },
        { type: "list", items: ["one", "two"] },
        { type: "code", value: "123456" },
        { type: "button", label: "Open", url: "https://example.com/a?b=1&c=2" },
      ],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("Tom &amp; Jerry&#39;s");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("width=device-width");
    expect(html).toContain('href="https://example.com/a?b=1&amp;c=2"');
    expect(text).toContain("Open: https://example.com/a?b=1&c=2");
    expect(text).toContain("- one");
    expect(text).toContain("123456");
    expect(() =>
      mailLayout({
        title: "x",
        lang: "en",
        blocks: [{ type: "button", label: "x", url: "javascript:alert(1)" }],
      }),
    ).toThrow(/Unsafe link/);
    expect(() => mailLayout({ title: "x", lang: " ", blocks: [] })).toThrow(/lang is required/);
    expect(() => safeUrl("/relative")).toThrow(/absolute/);
    expect(escapeHtml(`"'<>&`)).toBe("&quot;&#39;&lt;&gt;&amp;");
  });
  const hostile = `"><script>alert(1)</script><img src=x onerror=alert(1)>`;
  const logo = { src: "https://example.com/logo.png", alt: "Example", width: 120, height: 24 };

  test("text given to the logo, hero, items, button fallback and footer is escaped, and their links are restricted", () => {
    const { html } = mailLayout({
      title: "t",
      lang: "en",
      logo: { ...logo, alt: hostile },
      hero: { title: hostile, text: hostile },
      footer: { lines: [hostile], links: [{ label: hostile, url: "https://example.com/" }] },
      blocks: [
        {
          type: "items",
          items: [
            {
              title: hostile,
              meta: hostile,
              quote: hostile,
              link: { label: hostile, url: "https://example.com/" },
            },
          ],
        },
        { type: "button", label: hostile, url: "https://example.com/", fallbackText: hostile },
      ],
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;script&gt;");
    for (const unsafe of [
      { type: "items", items: [{ title: "x", link: { label: "x", url: "javascript:alert(1)" } }] },
    ] as const)
      expect(() => mailLayout({ title: "t", lang: "en", blocks: [unsafe] })).toThrow(/Unsafe link/);
    expect(() =>
      mailLayout({
        title: "t",
        lang: "en",
        footer: { links: [{ label: "x", url: "javascript:alert(1)" }] },
        blocks: [],
      }),
    ).toThrow(/Unsafe link/);
    expect(() =>
      mailLayout({
        title: "t",
        lang: "en",
        logo: { ...logo, src: "data:image/png;base64,AA" },
        blocks: [],
      }),
    ).toThrow(/Unsafe link/);
  });

  test("a logo needs its alt text and a real size", () => {
    expect(() =>
      mailLayout({ title: "t", lang: "en", logo: { ...logo, alt: " " }, blocks: [] }),
    ).toThrow(/logo.alt is required/);
    expect(() =>
      mailLayout({ title: "t", lang: "en", logo: { ...logo, width: 0 }, blocks: [] }),
    ).toThrow(/logo.width/);
  });

  test("a gradient button keeps the solid accent underneath, for clients that cannot draw a gradient", () => {
    const { html } = mailLayout({
      title: "t",
      lang: "en",
      theme: { accent: "#e02056", accentGradient: "linear-gradient(90deg, #d73d00, #de0690)" },
      blocks: [{ type: "button", label: "Go", url: "https://example.com/" }],
    });
    const cell = html.match(/<td class="mbtn"[^>]*>/)?.[0] ?? "";
    expect(cell).toContain('bgcolor="#e02056"');
    expect(cell).toContain("background-color:#e02056;");
    expect(cell).toContain("background-image:linear-gradient(90deg, #d73d00, #de0690);");
  });

  test("a theme value that could close the style it goes into is refused", () => {
    for (const theme of [
      { accent: 'red;" onmouseover="alert(1)' },
      { fontFamily: "x}</style><script>alert(1)</script>" },
      { dark: { text: "red;}body{display:none" } },
    ])
      expect(() =>
        mailLayout({ title: "t", lang: "en", theme, blocks: [{ type: "paragraph", text: "x" }] }),
      ).toThrow(/not allowed in a style/);
  });
});
