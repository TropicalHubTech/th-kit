# @tropicalhub/kit-mail

Declarative mail: a provider interface with four drivers (Resend-compatible HTTP, HubSpot transactional email, a development SMTP forwarder, an in-memory fake), `defineMailTemplate` with a registry validated at startup, a responsive layout with inline styles and a plain-text twin, a suppression list, unsubscribe headers and a `Mailer` that enqueues sending through `kit-queue`. No product copy: templates, branding and language belong to the consumer.

## Provider

```ts
interface MailProvider {
  name: string;
  send(message: MailMessage): Promise<SendResult>;
}
// MailMessage: { to, from, subject, html, text, replyTo?, headers?, tags?, attachments?, idempotencyKey?, template? }
// optional: assertTemplates(keys), called by createMailer at startup
```

- `createResendProvider({ apiKey, baseUrl?, fetch?, timeoutMs? })`: plain `fetch`, any Resend-compatible API. `idempotencyKey` becomes the `idempotency-key` header, `tags` become `[{ name, value }]`.
- `createHubspotTransactionalProvider({ accessToken, emailIds?, envelopeEmailId?, apiVersion?, sendIdNamespace?, omitFrom?, baseUrl?, fetch?, timeoutMs? })`: swapping `createResendProvider` for it is the app's only change (templates, queue, suppression and unsubscribe stay the same). HubSpot only sends transactional email already published in the portal: `emailIds` maps the template key to the email id (props become `customProperties`, read as `{{ custom.name }}`; the layout is HubSpot's) and `envelopeEmailId` uses a single email that prints `{{ custom.subject }}` and the kit's body (`html` and `text`; check in the portal whether the body needs `|safe`). A template without an id: `createMailer` refuses it at startup. Props must be flat (text, number, boolean, date), otherwise `hubspot_prop_not_flat`. Attachments: permanent error `hubspot_attachments_unsupported`. Several recipients become one send each. `idempotencyKey` becomes the `sendId` (a UUID stable per key and recipient; HubSpot's deduplication is permanent per portal, so environments that share a portal use a distinct `sendIdNamespace`). `tags` and `headers` do not exist in HubSpot; the unsubscribe link goes in `{{ custom.unsubscribe_url }}`. `contactProperties` is always empty. Errors tell you the fix (403 `MISSING_SCOPES`: the `transactional-email` scope and the transactional email add-on; 401: token). The send result is asynchronous (`statusId` becomes the `id`).
- `createDevProvider({ smtp: "localhost:1025", outboxDir? })`: Bun TCP, no dependency, only accepts a loopback host; with `outboxDir` it stores the `.html`, `.txt` and `.json` of each message. With neither, it fails at startup.
- `createFakeMailProvider()`: stores in `sent`, repeats the result for the same idempotency key like a real provider, `attempts` shows each call, `failNextWith` and `failAllWith` script failures. The fake is mandatory in tests and never goes to a deployed environment.

Delivery errors are typed: `MailDeliveryError` with `kind: "retryable" | "permanent"`, `status` and `retryAfterMs`. Network errors, 408, 409, 425, 429 and 5xx are `retryable` (the provider's `Retry-After` is respected, capped at 1 hour); 4xx and an invalid key are `permanent`. The message carries only a code and the status, never the response body, which may repeat the address.

## Declaring a template

```ts
const receipt = defineMailTemplate<{ orderNumber: string; link: string }>({
  key: "receipt",
  subject: ({ orderNumber }) => `Receipt for ${orderNumber}`,
  requiredProps: ["orderNumber", "link"], // if any is missing: refused before enqueueing, naming which
  render: ({ orderNumber, link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      blocks: [
        { type: "heading", text: orderNumber },
        { type: "button", label: "Open", url: link },
      ],
    }),
  optOut: false, // true: marketing, checks suppression and carries unsubscribe
});
```

`mailLayout({ title, lang, preheader?, brand?, logo?, hero?, blocks, footer?, theme? })` returns `{ html, text }` from the same blocks (`heading` with `level?`, `paragraph`, `button` with `fallbackText?`, `list`, `items`, `code`, `divider`, `note`), so the two never diverge. All text is escaped, only `http`, `https` and `mailto` links pass, `lang` is required, the default colors have high contrast and the theme is partial: a mail that passes nothing looks as it always did.

### The app's design system in the mail

Declare the theme once per app and reuse it in every template, so each mail has the face of the app from the first one:

```ts
const theme: Partial<MailTheme> = {
  background: "#f6f1e7",
  surface: "#ffffff",
  text: "#2f3a36",
  mutedText: "#5a6662",
  headingText: "#123b33",
  accent: "#c2185b", // solid fallback under the gradient (Outlook)
  accentGradient: "linear-gradient(90deg, #b3401a, #c2185b)",
  link: "#a3144c",
  line: "#e5dccd",
  headerBackground: "#123b33", // band with the logo and the hero
  headerText: "#f6f1e7",
  fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
  headingFontFamily: "'Lora', Georgia, serif",
  fontStylesheets: ["https://fonts.example.com/inter-lora.css"], // bonus only
  radius: 14,
  buttonRadius: 12,
  dark: { background: "#0d1a17", surface: "#15251f", text: "#d8dbd2", headingText: "#f6f1e7" },
};
mailLayout({
  title,
  lang: "en",
  logo: { src: "https://app.example.com/brand/logo.png", alt: "Example", width: 160, height: 24 },
  hero: { title: "Your access code", text: "Type it on the sign-in screen." },
  blocks,
  footer: { lines: ["Sent by Example."] },
  theme,
});
```

- `logo`: PNG or JPG at an absolute public URL (no SVG), `alt` required, `width` and `height` in px, optional `darkSrc` (used with `theme.dark`) and `href`.
- Derived roles follow their source when unset: `headingText` and `codeText` follow `text`, `link` follows `accent`, `line` and `codeBackground` follow `background`, `pageText`/`pageMutedText` follow `text`/`mutedText`, `headerText`/`headerMutedText` follow the page ones.
- `accentGradient` is painted over the solid `accent`, which is also the cell's `bgcolor`: Outlook shows the solid.
- `dark` sets `color-scheme: light dark` and recolors through `prefers-color-scheme` (Apple Mail, iOS Mail; Outlook.com through `data-ogsc`). Gmail's apps invert on their own: put the logo on a dark `headerBackground` so it survives.
- A theme value with `" < > { } ;`, a backslash or a line break throws: the theme cannot inject into the style. A subject with a line break (header injection) and a template without the text twin are refused. `createMailRegistry` rejects a duplicate key.

## Sending through the queue

```ts
import { createMailer } from "@tropicalhub/kit-mail/queue";
const mailer = createMailer({
  provider,
  from: "Shop <noreply@example.com>",
  templates: [receipt, promo],
  suppression,
  unsubscribeUrl: ({ address, category }) => link,
  onOutcome,
});
const worker = createWorker({ driver, jobs: [mailer.job], queues: { mail: 4 } });
await mailer.enqueue(store, {
  template: "receipt",
  to,
  props,
  idempotencyKey: `receipt:${orderId}`,
});
```

- The `mail.send` job runs on the `mail` queue (its own loop and pool), up to 5 attempts with backoff; the provider's idempotency key is `mail.send:<job id>`, stable across attempts (the key passed to `enqueue` only deduplicates the job in the queue).
- **Payload cleanup:** the job is `sensitivePayload`; the props (a login code, a reset link) stay while a retry may still need them and are wiped when the email goes out or dies. A dead job cannot be resent by an operator, because the content has already been wiped; enqueue it again.
- An invalid or duplicate address, or one in the reserved `.invalid` domain (anonymized account), is discarded; with no usable recipient the job ends as `skipped`, not as a failure.
- An `optOut` template: checks `suppression.isSuppressed(address, { template, category })`, carries one recipient per job (the unsubscribe link is personal) and the `List-Unsubscribe` and `List-Unsubscribe-Post` headers built from `unsubscribeUrl` (https required). `createUnsubscribeSigner(secret)` signs and verifies the token (HMAC-SHA256, does not expire); the page and the suppression table belong to the project. `createMemorySuppressionList()` is for tests.
- `onOutcome` receives the typed result: `succeeded` (with `result.status` equal to `sent`, with `id` and provider, or `skipped`, with `no_deliverable_recipient` or `suppressed`), `retrying` or `dead`. `mailer.deliver(payload, key)` runs the delivery without the queue, for tests and scripts.

## For AI agents

The package ships its own agent skill in `skills/tropicalhub-kit-mail/SKILL.md` (with `references/`), plus `llms.txt`, `llms-full.txt` and this `AGENTS.md`. Install the skills of every `@tropicalhub` package present in `node_modules` with `bunx @tropicalhub/skills install`: the command copies the `skills/` folder of each installed package into the agent's skills directory. Without the command, point the agent at `node_modules/@tropicalhub/kit-mail/llms-full.txt`. The skill covers the mental model, the minimal setup, the right patterns, the pitfalls and how to test with the fake.

## The second feature

Another email is another `defineMailTemplate` in the `templates` list; another vendor is another `MailProvider` object. The `Mailer` is not edited.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-mail`

- `function bareAddress(address: string): string`: The bare address inside `"Name <a@b>"`.
- `function classifyHttpStatus(status: number):`: HTTP status to retry decision, shared by HTTP providers.
- `function createDevProvider(options: DevProviderOptions): MailProvider`: Development driver: nothing leaves the machine.
- `function createFakeMailProvider(): FakeMailProvider`: Test driver: keeps every message in memory, never touches the network.
- `function createHubspotTransactionalProvider(`: HubSpot transactional single-send through `fetch`: no SDK.
- `function createMailRegistry(templates: readonly MailTemplate<never>[]): MailRegistry`: The templates a process can send.
- `function createMemorySuppressionList(): SuppressionList &`: An in-memory list for tests.
- `function createResendProvider(options: ResendOptions): MailProvider`: Resend (and any Resend-compatible API) through `fetch`: no SDK.
- `function createUnsubscribeSigner(`: Signs and verifies unsubscribe tokens (HMAC-SHA256, payload `{ e: address, c: category }` in base64url) with a secret of at least 16 characters (`minSecretLength` changes the floor; the default stays 16).
- `const DEFAULT_MAIL_THEME: MailTheme`: Neutral, high-contrast defaults (text on surface above 12:1, button text above 7:1).
- `function defineMailTemplate<P extends Record<string, unknown>>(`: Declares a mail template, validated at boot: `defineMailTemplate({ key: "welcome", subject: "Welcome", requiredProps: ["name"], render: ({ name }) => layout(...) })`.
- `interface DevProviderOptions`
- `function escapeHtml(value: string): string`
- `interface FakeMailProvider extends MailProvider`
- `interface HubspotTransactionalOptions`
- `function isPlausibleAddress(address: string): boolean`: A deliberately small check (one `@`, a dot in the domain, no spaces or angle brackets): the provider has the final say.
- `type MailBlock`
- `interface MailColors`: The colors a dark mode may replace.
- `class MailDeclarationError extends Error`: A wrong declaration, found at boot.
- `class MailDeliveryError extends Error`: Delivery failure, typed for the worker: `retryable` (network, rate limit, provider 5xx) is worth another attempt; `permanent` (rejected address, invalid key, malformed message) never will be.
- `type MailDeliveryErrorKind`
- `interface MailFooter`
- `interface MailHero`: The opening of the mail, in the header band (or on the page) under the logo: the title in the heading font and a line.
- `interface MailItem`: One row of an `items` block: a task, a notification, an order line.
- `function mailLayout(input: MailLayoutInput):`: Builds the html and its plain-text twin from the same blocks, so the two can never drift apart.
- `interface MailLayoutInput`
- `interface MailLink`: A link shown as text (an item's action, a footer link).
- `interface MailLogo`: The brand as an image.
- `interface MailMessage`: One message ready for the wire.
- `interface MailProvider`
- `interface MailRegistry`
- `interface MailRenderContext`: What the mailer knows about the one recipient a mail is rendered for.
- `interface MailTemplate<P extends Record<string, unknown>`
- `class MailTemplateError extends Error`: A template was given the wrong props or produced an unsendable mail.
- `interface MailTemplateSpec<P extends Record<string, unknown>>`
- `interface MailTheme extends MailColors`
- `const NO_SUPPRESSIONS: SuppressionList`
- `function parseRetryAfter(header: string | null, now`: "120" (seconds) or an HTTP date to milliseconds, capped so a hostile header cannot park a job for days.
- `function parseSmtpTarget(value: string): SmtpTarget`: `"localhost:1025"` to a target.
- `const recipientsOf`
- `interface RenderedMail`
- `interface ResendOptions`
- `function safeUrl(value: string): string`: Only http(s) and mailto links are allowed in a mail; anything else (javascript:, data:) throws.
- `interface SendResult`
- `async function sendViaSmtp(`: Sends one message and resolves when the server accepted it (250 after DATA).
- `interface SmtpTarget`
- `interface SuppressionList`: Who asked not to receive a category.
- `interface UnsubscribeClaims`
- `function unsubscribeHeaders(`: The two headers for one-click unsubscribe.
- `interface UnsubscribeSigner`

### `@tropicalhub/kit-mail/queue`

- `function createMailer(options: MailerOptions): Mailer`
- `interface Mailer`
- `interface MailerOptions`
- `interface MailPayload`
- `type MailResult`
- `interface SendMailInput`

<!-- exports:end -->
