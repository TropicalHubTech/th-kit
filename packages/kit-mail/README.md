<div align="center">

# 📧 @tropicalhub/kit-mail

**Declarative e-mail for Bun. Typed templates, a safe responsive layout, and a queue-backed mailer that never sends twice.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-mail?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-mail)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-mail?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-mail)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-mail)

</div>

---

## ✨ Why

- 🧾 **Templates are declarations.** `defineMailTemplate` validates at boot and refuses a mail with missing props before it is ever queued, naming exactly which ones.
- 🛡️ **A layout that cannot be abused.** Every text is escaped, only `http`, `https` and `mailto` links pass, a subject with a line break (header injection) is refused, and the plain-text twin is built from the same blocks so the two never drift apart.
- 🔁 **Safe retries.** The provider's idempotency key is stable across attempts, so a crash between "sent" and "marked done" never sends twice. Network errors, 408, 409, 425, 429 and 5xx retry (honoring Retry-After); other 4xx fail for good.
- 🙅 **Opt-out done right.** Suppression list, one-click `List-Unsubscribe` headers and signed unsubscribe tokens for marketing-like mail.
- 🔐 **Secrets do not linger.** Login codes and reset links in the props are wiped once the e-mail is sent or has died.
- 🧪 **Interchangeable drivers.** Resend-compatible HTTP, HubSpot transactional email, a dev SMTP forwarder, and an in-memory fake for tests. Moving from one to another is one line.
- 🌍 **No product copy.** Templates, brand and language belong to you.

## ⚡ Performance

A typical transactional mail renders to HTML and its plain-text twin in <!-- bench:mail.renderMicros -->9.9 µs.

| What                                                   | Measured                                                                                                                  |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Render (layout with 8 blocks, HTML and text)           | <!-- bench:mail.renderMicros -->9.9 µs, <!-- bench:mail.rendersPerSecond -->101,061 per second                            |
| `mailer.enqueue` (validation and job, in-memory queue) | <!-- bench:mail.enqueueMicros -->5.2 µs                                                                                   |
| `mailer.deliver` with the fake provider                | <!-- bench:mail.deliverMicros -->16.7 µs                                                                                  |
| Size, core / `/queue` (gzip)                           | <!-- bench:size.sizes.kit-mail.gzipBytes /1000 -->9.3 KB / <!-- bench:size.sizes.kit-mail/queue.gzipBytes /1000 -->2.0 KB |

No network and no database: the Postgres insert of a real enqueue and the provider's call cost far more than the kit does.

AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux; median of 3 runs on a machine checked for foreign load. Reproduce with `bun run bench` in the repository. Method and limitations: [docs/performance.md](https://github.com/TropicalHubTech/th-kit/blob/main/docs/performance.md).

## 📦 Install

```bash
bun add @tropicalhub/kit-mail @tropicalhub/kit-queue
```

```bash
npm install @tropicalhub/kit-mail @tropicalhub/kit-queue
pnpm add @tropicalhub/kit-mail @tropicalhub/kit-queue
```

> 🧰 `@tropicalhub/kit-queue` is a dependency of the queue-backed mailer (`@tropicalhub/kit-mail/queue`), and you need it to run the worker.

## 🚀 Quick start

Declare a template, plug a provider, enqueue, and let a worker deliver. This runs with no network and no database:

```ts
import { createMemoryQueue, createWorker } from "@tropicalhub/kit-queue";
import { createFakeMailProvider, defineMailTemplate, mailLayout } from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";

const receipt = defineMailTemplate<{ orderNumber: string; link: string }>({
  key: "receipt",
  subject: ({ orderNumber }) => `Receipt for order ${orderNumber}`,
  requiredProps: ["orderNumber", "link"],
  render: ({ orderNumber, link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      blocks: [
        { type: "heading", text: `Order ${orderNumber}` },
        { type: "button", label: "View receipt", url: link },
      ],
    }),
});

const provider = createFakeMailProvider();
const mailer = createMailer({
  provider,
  from: "Shop <noreply@example.com>",
  templates: [receipt],
});

const driver = createMemoryQueue();
const worker = createWorker({ driver, jobs: [mailer.job], queues: { mail: 2 } });

await mailer.enqueue(driver.store, {
  template: "receipt",
  to: "buyer@example.com",
  props: { orderNumber: "A-1001", link: "https://example.com/orders/A-1001" },
  idempotencyKey: "receipt:A-1001",
});
await worker.processAvailable();

console.log(provider.sent[0]?.subject); // "Receipt for order A-1001"
await worker.stop();
```

In production, swap the fake for a real provider and the memory queue for Postgres (`@tropicalhub/kit-queue/postgres`).

## 🧭 Core concepts

### 🔌 Providers

A provider is any object with `name` and `send(message)`. Four ship with the kit:

```ts
import {
  createDevProvider,
  createFakeMailProvider,
  createHubspotTransactionalProvider,
  createResendProvider,
} from "@tropicalhub/kit-mail";

// 🌐 Resend, or any Resend-compatible API. Plain fetch, no SDK.
const resend = createResendProvider({ apiKey: process.env.MAIL_API_KEY ?? "" });

// 🟠 HubSpot transactional email (see "Moving from Resend to HubSpot" below).
const hubspot = createHubspotTransactionalProvider({
  accessToken: process.env.HUBSPOT_TOKEN ?? "",
  emailIds: { receipt: 4126643121 },
});

// 🧑‍💻 Development: nothing leaves your machine.
const dev = createDevProvider({ smtp: "localhost:1025", outboxDir: "./outbox" });

// 🧪 Tests: keeps everything in memory.
const fake = createFakeMailProvider();
```

| Driver                               | Options                                                                                                                            | Notes                                                                                                                        |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `createResendProvider`               | `apiKey`, `baseUrl?`, `fetch?`, `timeoutMs?`                                                                                       | `idempotencyKey` becomes the `idempotency-key` header, `tags` become `[{ name, value }]`                                     |
| `createHubspotTransactionalProvider` | `accessToken`, `emailIds?`, `envelopeEmailId?`, `apiVersion?`, `sendIdNamespace?`, `omitFrom?`, `baseUrl?`, `fetch?`, `timeoutMs?` | One of `emailIds` or `envelopeEmailId` is required. `idempotencyKey` becomes a stable `sendId`                               |
| `createDevProvider`                  | `smtp?` (`"host:port"`), `outboxDir?`                                                                                              | Loopback hosts only. With `outboxDir`, writes `.html`, `.txt` and `.json` per message. Needs at least one of the two options |
| `createFakeMailProvider`             | none                                                                                                                               | `sent`, `attempts`, `failNextWith`, `failAllWith`, `clear`                                                                   |

Delivery errors are typed. `MailDeliveryError` carries `kind: "retryable" | "permanent"`, `status` and `retryAfterMs`. The message holds a code and the status only, never the provider's response body, which can echo the address.

### 🟠 Moving from Resend to HubSpot transactional mail

Start with Resend (or any Resend-compatible API). When the client contracts HubSpot's transactional email add-on, change the provider and nothing else: templates, queue, suppression, unsubscribe and your app code stay as they are.

```diff
 const mailer = createMailer({
-  provider: createResendProvider({ apiKey }),
+  provider: createHubspotTransactionalProvider({ accessToken, emailIds: { receipt: 4126643121 } }),
   from: "Shop <noreply@example.com>",
   templates: [receipt],
 });
```

HubSpot does not accept a rendered html body: it sends a transactional email that already exists in the portal and fills its variables. So the provider has two modes, and a template mapped in `emailIds` wins over the envelope:

| Mode            | Config                               | The layout lives in | How it works                                                                                                                                                                                            |
| --------------- | ------------------------------------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mapped template | `emailIds: { templateKey: emailId }` | HubSpot             | The props of the template (the same ones you pass to `enqueue`) become `customProperties`; the template reads them as `{{ custom.orderNumber }}`. The kit's `render` is not used for the wire           |
| Envelope        | `envelopeEmailId: <id>`              | The kit             | One HubSpot email prints `{{ custom.subject }}` and the rendered body, so every template keeps the layout and subject the kit renders. The html and text travel as `customProperties` `html` and `text` |

**Why this design.** The template key already travels with every message, so a key to emailId map is the simplest bridge that needs no change in how the app declares templates or calls the mailer. `MailMessage` gained an optional `template` field (`key`, `props`, and the personal `unsubscribeUrl` for opt-out templates) that Resend and the dev driver ignore. `createMailer` also calls an optional `provider.assertTemplates(keys)` at boot, so a template without an emailId fails when the app starts, not on the first customer's mail.

**Create the transactional email in HubSpot** (once per template, or once for the envelope):

1. Confirm the portal has the transactional email add-on (Marketing Hub Professional or Enterprise; ask HubSpot about the price). Without it every send answers `403 MISSING_SCOPES`.
2. Create a private app with the `transactional-email` scope and use its token as `accessToken`.
3. Authenticate the sending domain (DKIM and SPF) for the From address you pass to `createMailer`.
4. In Marketing > Email, create the email from a template that prints your variables as `{{ custom.<propName> }}`. Set the subscription type to **Transactional** (only the UI can do this; the API always creates a regular email) and publish it.
5. Copy the numeric id from the editor URL into `emailIds`. For the envelope, print `{{ custom.subject }}` as the subject and `{{ custom.html }}` as the body, then preview it: if the tags show up as text, the body needs HubL's `safe` filter (`{{ custom.html|safe }}`); check this once in a test send before relying on the mode.

**What differs from Resend.**

- Layout in mapped mode is the HubSpot template, not `mailLayout`. Keep prop names equal to the `{{ custom.* }}` names. A name the template reads but the props lack makes HubSpot drop the send later with `MISSING_TEMPLATE_PROPERTIES`.
- Props must be flat: strings, numbers, booleans and dates. An array or object fails with a permanent `hubspot_prop_not_flat` error; build lists as an HTML string yourself.
- Attachments are refused with a permanent `hubspot_attachments_unsupported` error (single-send has none). Send a link in the props or keep that template on another provider.
- The single-send takes one `to`, so several recipients become one email each, each with its own `sendId`. `cc` and `bcc` are not part of `MailMessage`; `replyTo` is passed.
- `tags` and custom `headers` (including `List-Unsubscribe`) have no equivalent and are not sent. For an opt-out template the personal link reaches the HubSpot template as `{{ custom.unsubscribe_url }}`. Marketing-like mail that needs one-click unsubscribe headers is better kept on a marketing provider.
- `idempotencyKey` becomes the `sendId` (a UUID derived from the key and the recipient). HubSpot sends at most one email per `sendId`, so a retry after a lost answer never doubles. Without a key the `sendId` is random per call. Unlike Resend's time-limited idempotency key, HubSpot's dedupe is permanent per portal and can still answer `200` for a repeat, so two environments sharing a portal (or a database that was reset, restarting job ids at 1) would silently drop each other's mail. Set `sendIdNamespace` (for example the environment name) in every environment that is not the only user of the portal; a deliberate resend needs a new key.
- The answer is asynchronous: a `200` returns a `statusId` (it becomes `SendResult.id`) and the real outcome, such as a bounce or `INVALID_FROM_ADDRESS`, is read from HubSpot's email send status endpoint.
- `contactProperties` is always empty, so no personal data is written to the HubSpot contact.
- Errors name the fix: `403 MISSING_SCOPES` says to add the scope and check the add-on, `401` an invalid token, an unmapped template the exact `emailIds` entry to add. The response body is never put in a message.

### 🧾 Templates

```ts
import { defineMailTemplate, mailLayout } from "@tropicalhub/kit-mail";

const welcome = defineMailTemplate<{ name: string; link: string }>({
  key: "welcome",
  subject: ({ name }) => `Welcome, ${name}`, // or a plain string
  requiredProps: ["name", "link"], // missing ones are refused before queueing
  render: ({ name, link }) =>
    mailLayout({
      title: "Welcome",
      lang: "en",
      preheader: "Your account is ready",
      blocks: [
        { type: "heading", text: `Hi ${name}` },
        { type: "paragraph", text: "Your account is ready." },
        { type: "button", label: "Get started", url: link },
        { type: "note", text: "If this was not you, ignore this e-mail." },
      ],
    }),
});
```

`mailLayout({ title, lang, preheader?, brand?, logo?, hero?, blocks, footer?, theme? })` returns `{ html, text }` from the same blocks.

| Block       | Shape                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `heading`   | `{ type: "heading", text, level? }` (`level: 2` for sections under a hero)                          |
| `paragraph` | `{ type: "paragraph", text }`                                                                       |
| `button`    | `{ type: "button", label, url, fallbackText? }` (`fallbackText` also prints the link written out)   |
| `list`      | `{ type: "list", items: string[] }`                                                                 |
| `items`     | `{ type: "items", items: { title, meta?, quote?, link?: { label, url } }[] }` (rows with hairlines) |
| `code`      | `{ type: "code", value }` (a login code, an order number)                                           |
| `divider`   | `{ type: "divider" }`                                                                               |
| `note`      | `{ type: "note", text }` (small print)                                                              |

`lang` is required (it drives hyphenation and screen readers). The default theme has high contrast (text above 12:1, button text above 7:1) and `theme` is partial, so you override only what you need:

```ts
import { mailLayout } from "@tropicalhub/kit-mail";

mailLayout({
  title: "Hello",
  lang: "en",
  theme: { accent: "#0f766e", fontFamily: "Georgia, serif" },
  blocks: [{ type: "paragraph", text: "Themed." }],
});
```

#### 🎨 The mail with the face of your app

Declare the theme once per app, so every mail is born with its design system. Everything is optional, and a mail that passes nothing looks exactly as before.

```ts
import { mailLayout, type MailTheme } from "@tropicalhub/kit-mail";

const theme: Partial<MailTheme> = {
  background: "#f6f1e7", // page
  surface: "#ffffff", // card: long text stays on a calm background
  text: "#2f3a36",
  mutedText: "#5a6662",
  headingText: "#123b33",
  accent: "#c2185b", // solid button, and the fallback under the gradient
  accentGradient: "linear-gradient(90deg, #b3401a, #c2185b)",
  link: "#a3144c",
  line: "#e5dccd", // dividers, item rows, quote rule, code border
  codeBackground: "#f6f1e7",
  headerBackground: "#123b33", // a band at the top of the card for the logo and the hero
  headerText: "#f6f1e7",
  headerMutedText: "#cfd8d2",
  fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
  headingFontFamily: "'Lora', Georgia, serif",
  fontStylesheets: ["https://fonts.example.com/inter-lora.css"], // a bonus: Gmail and Outlook use the fallbacks
  radius: 14,
  buttonRadius: 12,
  dark: { background: "#0d1a17", surface: "#15251f", text: "#d8dbd2", headingText: "#f6f1e7" },
};

mailLayout({
  title: "Your access code",
  lang: "en",
  logo: {
    src: "https://app.example.com/brand/logo-light.png", // PNG or JPG: mail clients block SVG
    alt: "Example", // required
    width: 160,
    height: 24,
    href: "https://app.example.com",
  },
  hero: { title: "Your access code", text: "Type it on the sign-in screen." },
  blocks: [
    { type: "code", value: "48291377" },
    { type: "note", text: "If you did not ask for it, ignore this e-mail." },
  ],
  footer: { lines: ["Sent by Example. No need to reply."] },
  theme,
});
```

| Theme key                                           | What it does                                                                                                                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `background`, `surface`, `text`, `mutedText`        | Page, card and text colors.                                                                                                                                             |
| `accent`, `onAccent`, `accentGradient`              | The button. The gradient is a `background-image` over the solid `accent` (also the cell's `bgcolor`), so Outlook draws the solid color.                                 |
| `headingText`, `link`, `line`                       | Headings, text links (keep 4.5:1 on `surface`) and hairlines. Unset, they follow `text`, `accent` and `background`.                                                     |
| `codeBackground`, `codeText`, `codeFontFamily`      | The `code` block. A border in `line` appears when it differs from `codeBackground`.                                                                                     |
| `headerBackground`, `headerText`, `headerMutedText` | A band at the top of the card holding the logo and the hero. Unset, they sit on the page, in `pageText` and `pageMutedText`.                                            |
| `pageText`, `pageMutedText`                         | Text right on the page: the hero without a band, the brand line and the footer.                                                                                         |
| `fontFamily`, `headingFontFamily`                   | Body and heading stacks. End each one in a family every client has.                                                                                                     |
| `fontStylesheets`                                   | Web font stylesheets, linked as a bonus and hidden from Outlook for Windows.                                                                                            |
| `radius`, `buttonRadius`                            | Card corners, and button and code corners, in px.                                                                                                                       |
| `dark`                                              | Colors for clients that honor `prefers-color-scheme` (Apple Mail, iOS Mail, Outlook.com). With it the mail declares `color-scheme: light dark`; without it, light only. |

- **Dark mode.** Clients that honor the declaration use `dark` and swap the logo for `logo.darkSrc`. Clients that invert on their own (the Gmail apps) ignore it: a band in a dark brand color and a logo drawn for it survive the inversion untouched, and the body is recolored.
- **Images.** The logo is a PNG or JPG at an absolute public address (export it at 2x or 3x), `alt` is required and the size is declared. Keep that address outside any access barrier of the environment.
- **Safe by construction.** Every text (hero, items, footer, alt, fallback) is escaped, every link passes `safeUrl`, and a theme value with a character that could close a style (`" < > { } ;`) is refused.

`createMailRegistry` rejects a duplicate key, and a template without a plain-text twin is refused.

### 📬 Sending through the queue

`createMailer` turns mail into a `kit-queue` job (`mail.send`, on its own `mail` queue, up to 5 attempts with backoff).

```ts
import { createWorker } from "@tropicalhub/kit-queue";
import { createPostgresDriver } from "@tropicalhub/kit-queue/postgres";
import { createMailer } from "@tropicalhub/kit-mail/queue";

const mailer = createMailer({
  provider: resend,
  from: "Shop <noreply@example.com>",
  replyTo: "support@example.com",
  templates: [welcome],
  onOutcome: (outcome) => console.log(outcome.status), // succeeded (result.status: sent or skipped), retrying or dead
});

const worker = createWorker({
  driver: createPostgresDriver({ url: process.env.DATABASE_URL! }),
  jobs: [mailer.job],
  queues: { mail: 4 },
});
await worker.start();

// Anywhere in your app:
await mailer.enqueue(store, {
  template: "welcome",
  to: "ana@example.com",
  props: { name: "Ana", link: "https://example.com/start" },
  idempotencyKey: "welcome:ana",
});
```

What the mailer does for you:

- 🧐 `mailer.enqueue` validates the template and props right away, so a caller bug fails in the caller, not in the worker.
- 🗑️ Invalid, duplicated or `.invalid`-domain addresses (anonymised accounts) are dropped. With no usable recipient the job ends as `skipped`, not as a failure.
- 🔑 The provider idempotency key is `mail.send:<job id>`, stable across attempts. The key you pass to `enqueue` only dedupes the job itself.
- 🧹 The job is `sensitivePayload`: props are kept while a retry may need them and wiped when the mail goes out or dies. A dead mail cannot be resent by an operator because its content is gone. Enqueue it again.
- 📎 Pass `attachments: [{ filename, contentType, content: Uint8Array }]` and the mailer handles the encoding.
- 🧪 `mailer.deliver(payload, key)` runs a delivery without a queue, for tests and scripts.

<details>
<summary><b>⚙️ All mailer options</b></summary>

| Option                     | Default       | Purpose                                                                                                                                       |
| -------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`                 | required      | A `MailProvider`                                                                                                                              |
| `from`                     | required      | `"Name <address>"` or a bare address                                                                                                          |
| `replyTo`                  | none          | Reply-To address                                                                                                                              |
| `templates`                | required      | The templates this process can send                                                                                                           |
| `suppression`              | none          | A `SuppressionList` consulted for `optOut` templates                                                                                          |
| `unsubscribeUrl`           | none          | Builds a recipient's personal link. Required if any template is `optOut`                                                                      |
| `allowInsecureUnsubscribe` | `false`       | Accept an http link (local development and E2E only)                                                                                          |
| `queue`                    | `"mail"`      | Queue name                                                                                                                                    |
| `kind`                     | `"mail.send"` | Job kind                                                                                                                                      |
| `attempts`                 | `5`           | Safe to repeat thanks to the stable idempotency key                                                                                           |
| `backoff`                  | queue default | `{ baseMs, maxMs }`                                                                                                                           |
| `timeoutMs`                | `30000`       | Per-attempt timeout                                                                                                                           |
| `onOutcome`                | none          | `succeeded` (`result.status` `sent` with `id` and provider, or `skipped` with `no_deliverable_recipient` or `suppressed`), `retrying`, `dead` |

</details>

### 🙅 Opt-out mail and unsubscribe

Mark marketing-like templates with `optOut: true`. The mailer then consults your suppression list, sends one recipient per job (the unsubscribe link is personal) and adds the `List-Unsubscribe` and `List-Unsubscribe-Post` headers. The link must be https.

```ts
import {
  createFakeMailProvider,
  createMemorySuppressionList,
  createUnsubscribeSigner,
  defineMailTemplate,
  mailLayout,
} from "@tropicalhub/kit-mail";
import { createMailer } from "@tropicalhub/kit-mail/queue";

const signer = createUnsubscribeSigner(process.env.UNSUBSCRIBE_SECRET ?? ""); // 16+ characters
const suppression = createMemorySuppressionList(); // use your own table in production

const promo = defineMailTemplate<{ headline: string }>({
  key: "promo",
  subject: ({ headline }) => headline,
  requiredProps: ["headline"],
  optOut: true,
  render: ({ headline }, { unsubscribeUrl }) =>
    mailLayout({
      title: headline,
      lang: "en",
      blocks: [
        { type: "heading", text: headline },
        ...(unsubscribeUrl
          ? [{ type: "button" as const, label: "Unsubscribe", url: unsubscribeUrl }]
          : []),
      ],
    }),
});

const mailer = createMailer({
  provider: createFakeMailProvider(),
  from: "Shop <noreply@example.com>",
  templates: [promo],
  suppression,
  unsubscribeUrl: async ({ address, category }) =>
    `https://example.com/unsubscribe?t=${await signer.create({ address, category })}`,
});
```

On your unsubscribe page, `await signer.verify(token)` returns `{ address, category }` or `null` for anything tampered with. Tokens use HMAC-SHA256 and never expire, because a link already sitting in an inbox must keep working. The page and the suppression table are yours.

## 🧪 Testing and fakes

`createFakeMailProvider()` is meant for tests and must never run in a published environment.

```ts
import { createFakeMailProvider, MailDeliveryError } from "@tropicalhub/kit-mail";

const provider = createFakeMailProvider();

provider.failNextWith(new MailDeliveryError("rate_limited", { retryable: true, status: 429 }));
// ...run your worker, then assert:
provider.sent; // accepted messages, in order (a repeated idempotency key is accepted once)
provider.attempts; // every call, with its idempotency key, to prove retries reuse it
provider.clear();
```

Pair it with `createMemoryQueue` and `createFakeClock` from `@tropicalhub/kit-queue` to test backoff without waiting.

## 🧩 Entry points

| Import                        | What is inside                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `@tropicalhub/kit-mail`       | Providers, `defineMailTemplate`, `mailLayout`, registry, suppression, unsubscribe helpers, errors |
| `@tropicalhub/kit-mail/queue` | `createMailer`                                                                                    |

## 🤝 Pairs well with

- 🚦 [`@tropicalhub/kit-queue`](https://www.npmjs.com/package/@tropicalhub/kit-queue) runs the mailer: leases, retries, per-queue pools and the in-memory driver.
- 📡 [`@tropicalhub/kit-realtime`](https://www.npmjs.com/package/@tropicalhub/kit-realtime) to tell the browser when a mail went out.
- 🤖 [`@tropicalhub/kit-ai`](https://www.npmjs.com/package/@tropicalhub/kit-ai) and 🛠️ [`@tropicalhub/kit-tools`](https://www.npmjs.com/package/@tropicalhub/kit-tools) for assistants that trigger mail.

## 🤖 For AI agents

This package ships its own agent skill, plus `llms.txt`, `llms-full.txt` and `AGENTS.md`, so coding agents (Claude Code, Cursor, Codex and others) can use it correctly. Install the skills of every `@tropicalhub` package found in your `node_modules`:

```sh
bunx @tropicalhub/skills install
```

The command copies the `skills/` folder of each installed package into your agent's skills directory. The skill for this package is `tropicalhub-kit-mail`; it covers setup, the right patterns, common pitfalls and how to test. Without the command, point the agent at `node_modules/@tropicalhub/kit-mail/llms-full.txt`.

MIT © Tropical Hub
