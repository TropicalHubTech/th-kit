---
name: tropicalhub-kit-mail
description: Guides correct use of @tropicalhub/kit-mail, declarative e-mail for Bun (createResendProvider, createDevProvider, createFakeMailProvider, createHubspotTransactionalProvider, defineMailTemplate, mailLayout, createMailer from @tropicalhub/kit-mail/queue, createUnsubscribeSigner, createMemorySuppressionList). Use when the user asks to send e-mail, transactional mail, login codes, receipts, password resets, marketing or opt-out mail, unsubscribe links or List-Unsubscribe headers, suppression lists, mail templates or layouts, attachments, Resend or HubSpot or SMTP providers, a verified sending domain and from address, retries and idempotency of mail, or when code imports @tropicalhub/kit-mail or @tropicalhub/kit-mail/queue. Also use to test mail with the fake provider.
---

# @tropicalhub/kit-mail

Use this skill whenever code sends, templates or tests e-mail with `@tropicalhub/kit-mail`. Runtime is Bun. The queue-backed mailer sits on `@tropicalhub/kit-queue` (installed as a dependency); read the `tropicalhub-kit-queue` skill for workers, migrations and retries.

## Mental model

- A provider is a swappable object with `send(message)`: Resend-compatible HTTP, HubSpot transactional, a dev SMTP/outbox forwarder, or an in-memory fake. Changing provider changes one line; templates, queue, suppression and unsubscribe stay.
- A mail is a declaration: `defineMailTemplate({ key, subject, requiredProps, render })`. `render` returns `{ html, text }`; `mailLayout` builds both from the same blocks.
- Two ways to send:
  - `createMailer` from `@tropicalhub/kit-mail/queue`: the mail becomes a `mail.send` job. It renders in the worker, applies recipient rules, suppression and unsubscribe headers, retries with backoff, and wipes the props when done. Default for almost everything.
  - The provider directly (`provider.send(...)`): no queue, no retry, no suppression, no cleanup. Use only for best-effort, deadline-bound mail inside a request (a login code the person is waiting for), and handle `MailDeliveryError` yourself.
- The kit ships no product copy, brand or language: templates belong to the consumer.

## Setup (queue-backed mailer)

```ts
// mailer.ts
import {
  createDevProvider,
  createFakeMailProvider,
  createResendProvider,
  defineMailTemplate,
  mailLayout,
  type MailProvider,
} from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";

export function buildProvider(env: Record<string, string | undefined>): MailProvider {
  if (env.NODE_ENV === "test") return createFakeMailProvider();
  const apiKey = env.RESEND_API_KEY; // narrow first: exactOptionalPropertyTypes rejects string | undefined
  if (apiKey) return createResendProvider({ apiKey });
  return createDevProvider({ smtp: "localhost:1025", outboxDir: ".outbox" }); // loopback only
}

export const receipt = defineMailTemplate<{ orderNumber: string; link: string }>({
  key: "receipt",
  subject: ({ orderNumber }) => `Receipt for ${orderNumber}`,
  requiredProps: ["orderNumber", "link"],
  render: ({ orderNumber, link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en", // required
      blocks: [
        { type: "heading", text: orderNumber },
        { type: "button", label: "Open", url: link },
      ],
    }),
});

export const mailer = createMailer({
  provider: buildProvider(process.env),
  from: "Shop <noreply@example.com>", // an address on a domain verified at the provider
  templates: [receipt],
});
```

Wire the worker (without this nothing is ever sent):

```ts
// worker.ts
import { createWorker } from "@tropicalhub/kit-queue";
import { createPostgresDriver } from "@tropicalhub/kit-queue/postgres";
import { mailer } from "./mailer";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is required");
const driver = createPostgresDriver({ url }); // see tropicalhub-kit-queue
const worker = createWorker({
  driver,
  jobs: [mailer.job /* your other jobs */],
  queues: { mail: 4 },
});
await worker.start();
```

Enqueue:

```ts
import { createPostgresStore, fromBunSql } from "@tropicalhub/kit-queue/postgres"; // store: QueueStore
import { mailer } from "./mailer";

declare const sql: Bun.SQL; // your Bun.SQL connection
declare const orderId: string;
const store = createPostgresStore(fromBunSql(sql));

await mailer.enqueue(store, {
  template: "receipt",
  to: "customer@example.com",
  props: { orderNumber: "1042", link: "https://shop.example.com/r/1042" },
  idempotencyKey: `receipt:${orderId}`,
});
```

`store` is a `QueueStore` (`createPostgresStore(fromBunSql(sql))`, or `queue.store` of a memory queue). To make the mail exist only if your transaction commits, build the store on the transaction: `createPostgresStore(fromBunSql(tx))`.

## Patterns

### 1. Choose the provider

- `createResendProvider({ apiKey, baseUrl?, fetch?, timeoutMs? })`: plain `fetch`, any Resend-compatible API, timeout default 15 s. `idempotencyKey` becomes the `idempotency-key` header.
- `createHubspotTransactionalProvider({ accessToken, emailIds, ... })`: HubSpot only sends transactional emails already published in the portal; `emailIds` maps template key to email id, props become custom properties (flat values only), no attachments, no `tags` or `headers`. `createMailer` refuses at boot a template without an id. Details in `references/providers-and-delivery.md`.
- `createDevProvider({ smtp?, outboxDir? })`: for local development; needs at least one of the two or it throws at boot; only loopback hosts.
- `createFakeMailProvider()`: tests only.

### 2. Sender and domain

The kit does not check `from`. Real providers reject mail from an unverified domain (Resend: add the domain, publish the DNS records, wait until verified). Verify the domain before go-live, use an address on it, and keep one `from` per mailer. A rejected sender is a permanent 4xx: the job dies, it is not retried.

### 3. Templates

- `requiredProps` lists every prop `render` reads; missing, null or empty-string props make `enqueue` throw `MailTemplateError` naming them, so a caller bug fails at the call site, not in the worker.
- Return both `html` and `text` (use `mailLayout`; blocks: `heading`, `paragraph`, `button`, `list`, `code`, `divider`, `note`). Text is escaped, links must be http, https or mailto, and the subject must have no line break.
- Duplicate keys throw `MailDeclarationError` at boot.

### 4. Transactional vs opt-out

Default (`optOut: false`) is transactional: receipts, codes, resets. It ignores the suppression list and adds no unsubscribe headers. Marketing-like mail sets `optOut: true`:

```ts
import {
  createMemorySuppressionList,
  createUnsubscribeSigner,
  defineMailTemplate,
  mailLayout,
  type MailProvider,
} from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";

declare const provider: MailProvider; // from the setup above
declare const from: string;

const secret = process.env.UNSUBSCRIBE_SECRET;
if (!secret) throw new Error("UNSUBSCRIBE_SECRET is required");
const signer = createUnsubscribeSigner(secret); // at least 16 characters; tokens never expire
const suppression = createMemorySuppressionList(); // production: a SuppressionList backed by your table

const news = defineMailTemplate<{ name: string }>({
  key: "news",
  subject: "News",
  requiredProps: ["name"],
  optOut: true,
  category: "marketing", // passed to the suppression check, default is the key
  render: ({ name }, { unsubscribeUrl }) =>
    mailLayout({
      title: "News",
      lang: "en",
      blocks: [
        { type: "paragraph", text: name },
        ...(unsubscribeUrl ? [{ type: "note" as const, text: unsubscribeUrl }] : []),
      ],
    }),
});

const mailer = createMailer({
  provider,
  from,
  templates: [news],
  suppression,
  unsubscribeUrl: async ({ address, category }) =>
    `https://app.example.com/unsubscribe?t=${await signer.create({ address, category })}`,
});
```

You own the unsubscribe page and the suppression table: the page calls `signer.verify(token)` and stores the address and category; it must also accept the POST that mail clients send for one-click unsubscribe (`List-Unsubscribe-Post`). Opt-out mail takes exactly one recipient per `enqueue` (the link is personal).

### 4b. Attachments

`SendMailInput.attachments` takes `{ filename, contentType, content: Uint8Array }`. Through the queue the bytes are stored as base64 inside the job payload (JSON), so keep files small; the payload is wiped when the job ends. `mailer.deliver(payload)` and provider calls use bytes or `contentBase64` accordingly (`MailPayload.attachments[].contentBase64`).

### 5. Idempotency and retries

Pass `idempotencyKey` from a business fact (`receipt:${orderId}`): the same key on the queue never enqueues twice. The provider's own idempotency key is `mail.send:<job id>`, stable across attempts, so a crash between "sent" and "marked done" does not send twice. Defaults: queue `mail`, kind `mail.send`, 5 attempts, 30 s timeout. Retryable errors (network, 408, 409, 425, 429, 5xx) retry with backoff and honor `Retry-After` up to 1 hour; other 4xx die at once.

### 6. Outcomes

`onOutcome` on `createMailer` gets the job outcome. A mail skipped for no deliverable recipient or suppression is a successful job: check `outcome.status === "succeeded" && outcome.result.status === "skipped"` (`reason`: `no_deliverable_recipient` or `suppressed`); `sent` carries `id` and provider. `retrying` and `dead` carry `error`.

### 7. Direct provider use (deadline-bound, best effort)

```ts
import { MailDeliveryError } from "@tropicalhub/kit-mail";
try {
  await provider.send({
    to,
    from: "Shop <noreply@example.com>",
    subject: "Your code",
    html: `<p>Your code is <strong>${code}</strong></p>`,
    text: `Your code is ${code}`,
    idempotencyKey: `login-code:${userId}:${code}`,
  });
} catch (error) {
  if (error instanceof MailDeliveryError) return { sent: false, retryable: error.retryable };
  throw error;
}
```

`html` and `text` are both required. Use a short `timeoutMs` on the provider for this path. Nothing here filters recipients, renders templates or wipes data: never log the message.

### The app's theme in every mail

Declare one `Partial<MailTheme>` per app (colors, `headingFontFamily`, `radius`, `buttonRadius`, `accentGradient`, `headerBackground`, `dark`) and a small wrapper that adds `logo`, `footer` and `theme` to every `mailLayout` call, so each template only declares its `hero` and blocks:

```ts
const appLayout = (input: Pick<MailLayoutInput, "title" | "preheader" | "hero" | "blocks">) =>
  mailLayout({
    ...input,
    lang: "en",
    logo: { src: `${publicUrl}/brand/logo.png`, alt: "Example", width: 160, height: 24 },
    footer: { lines: ["Sent by Example. No need to reply."] },
    theme,
  });
```

If the brand needs something the layout does not accept, fix it in the layout (an issue or PR to the kit), never with a hand-written HTML for one mail.

## Pitfalls

- No worker draining queue `mail` with `jobs: [mailer.job]` means mail sits queued forever. The `kit-queue` migration (`sql/queue.sql`) must be applied.
- Without `idempotencyKey` every `enqueue` creates a new mail (a double click sends twice). Idempotency keys live as long as the job rows (until retention purges them).
- The mailer lowercases and dedupes `to` as given and checks `.invalid` on the raw string: pass bare addresses (`a@b.com`), not `"Name <a@b.com>"`. Addresses on `.invalid` (anonymized accounts) and malformed ones are dropped; with none left the job is skipped, not failed.
- Props are stored as JSON in the job payload until the mail is sent or dies, then wiped (`sensitivePayload`). Pass only what the template needs; no functions, Dates become strings. A dead mail cannot be retried by an operator: enqueue again.
- `optOut: true` without `unsubscribeUrl` in `createMailer` throws at boot. Unsubscribe links must be https; `allowInsecureUnsubscribe: true` is for local dev and E2E only.
- Do not mark login codes or receipts `optOut` (they could be suppressed away), and do not send marketing as transactional (it ignores opt-outs).
- Template render errors are permanent (`template_failed`); unknown template key at the worker is permanent (`unknown_template`).
- A non-`MailDeliveryError` thrown by a custom provider is retried as a plain error; wrap provider failures in `MailDeliveryError` with `retryable` set correctly.
- `tags` from `SendMailInput` are passed as given; letters, digits, dash and underscore only (the mailer sanitizes only `template` and `category`).
- `exactOptionalPropertyTypes` is on in the kit's own config: narrow env vars to `string` before passing them (`apiKey`, `accessToken`, `smtp`, `replyTo`), and do not pass `fetch: undefined`.
- The logo is a PNG or JPG at an absolute public URL (no SVG, no relative path), with `alt`, `width` and `height`; the URL must be reachable without signing in.
- `accentGradient` alone is not enough for Outlook: `accent` is the solid it shows. Both must reach 4.5:1 with `onAccent`.
- Web fonts (`fontStylesheets`) are a bonus: end every stack in a family every client has (Georgia, Arial).
- The fake provider and the dev provider must never run in a published environment; fail the boot if `apiKey` is missing in production instead of falling back.

## Test with the fake

```ts
import { expect, test } from "bun:test";
import { createFakeClock, createMemoryQueue, createWorker } from "@tropicalhub/kit-queue";
import { createFakeMailProvider, MailDeliveryError } from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";
import { receipt } from "./mailer"; // the template declared in the setup above

test("a 503 is retried and the mail is sent once", async () => {
  const provider = createFakeMailProvider();
  const mailer = createMailer({
    provider,
    from: "Shop <noreply@example.com>",
    templates: [receipt],
  });
  const clock = createFakeClock();
  const queue = createMemoryQueue({ clock }); // the same clock object goes to the worker
  const worker = createWorker({ driver: queue, jobs: [mailer.job], queues: { mail: 1 }, clock });

  provider.failNextWith(
    new MailDeliveryError("mail_provider_http_503", { retryable: true, status: 503 }),
  );
  await mailer.enqueue(queue.store, {
    template: "receipt",
    to: "a@example.com",
    props: { orderNumber: "1", link: "https://x.test" },
  });
  await worker.processAvailable(); // first attempt fails, retry is scheduled
  expect(provider.sent).toHaveLength(0);
  clock.advance(1_000); // the first retry is due between 500 ms and 1 s after the failure
  await worker.processAvailable();
  expect(provider.sent).toHaveLength(1);
  expect(provider.attempts).toHaveLength(2); // same idempotencyKey on both calls
});
```

Rules for this kind of test:

- The queue and the worker must receive the same `createFakeClock()` object. The memory queue stores run times from its clock and the worker decides what is due from its own; with two clocks (or none on the worker) `clock.advance` does not move the retry and the second `processAvailable()` runs too early or never.
- Default backoff of a mail job is `{ baseMs: 1_000, maxMs: 300_000 }` with equal jitter and 5 attempts: the first retry is due 500 to 1000 ms after the failure (`clock.advance(1_000)` always suffices), the second 1 to 2 s, then doubling up to 5 minutes. For an exact delay pass `random: () => 0.5` to `createWorker` (first retry at 750 ms) or `backoff` to `createMailer`. A `retryAfterMs` on the error replaces the backoff.
- Type names for test helpers come from `@tropicalhub/kit-queue`: `Clock` (what `createWorker({ clock })` takes), `FakeClock` (adds `advance`), `QueueDriver` (the `driver`), `MemoryQueue` (a driver with `.store`), `QueueStore` (what `enqueue` takes).

### Same test on real Postgres

To prove the retry against the real `jobs` table (a throwaway database in `DATABASE_URL`, with `sql/queue.sql` applied; see `tropicalhub-kit-queue`), swap the memory queue for the Postgres store and driver, and pass the same fake `clock` to all three: `createPostgresStore(db, { clock })`, `createPostgresDriver({ url, clock })` and `createWorker({ clock })`. Everything else, including `clock.advance(1_000)`, is unchanged.

```ts
import { createFakeClock, createWorker } from "@tropicalhub/kit-queue";
import {
  createPostgresDriver,
  createPostgresStore,
  fromBunSql,
} from "@tropicalhub/kit-queue/postgres";

const raw = process.env.DATABASE_URL;
if (!raw) throw new Error("DATABASE_URL is required (a throwaway database)");
const url: string = raw;
const sql = new Bun.SQL(url);
await sql.unsafe("TRUNCATE jobs RESTART IDENTITY");

const clock = createFakeClock();
const store = createPostgresStore(fromBunSql(sql), { clock });
const worker = createWorker({
  driver: createPostgresDriver({ url, clock }),
  jobs: [mailer.job],
  queues: { mail: 1 },
  clock,
});
// provider.failNextWith(...), await mailer.enqueue(store, ...), processAvailable(), clock.advance(1_000) as above
await worker.stop(); // closes the driver's pools
```

`mailer.deliver(payload, key)` runs the delivery without a queue. See `references/providers-and-delivery.md` for suppression and unsubscribe tests.

## Checklist

- [ ] Sending domain verified at the provider; `from` uses it.
- [ ] Provider chosen from env; production fails loudly without credentials; fake only in tests.
- [ ] Each template has accurate `requiredProps`, both html and text, `lang` set.
- [ ] One theme for the app (logo with `alt`, colors, fonts with fallbacks, gradient with solid `accent`), checked at 600 px and 375 px, light and dark.
- [ ] Transactional vs `optOut` chosen per template; opt-out has `unsubscribeUrl`, a page, a POST handler and a suppression table.
- [ ] `idempotencyKey` on every enqueue that must not duplicate.
- [ ] Worker runs `jobs: [mailer.job]` with `queues: { mail: n }`; queue migration applied.
- [ ] Attachments are small; `to` addresses are bare.
- [ ] Tests use the fake provider, a memory queue and `processAvailable()`.
- [ ] More detail: `node_modules/@tropicalhub/kit-mail/llms-full.txt` and `node_modules/@tropicalhub/kit-mail/README.md`.
