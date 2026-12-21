# @tropicalhub/kit-mail

## 0.4.0

### Minor Changes

- The mail layout takes the face of the app. `mailLayout` accepts a `logo` (an image with required `alt`, a size, an optional dark version and link), a `hero` (the opening title and line, in a colored header band or on the page) and a `footer`. The theme gains a heading font, link, line and code colors, a header band, colors for text right on the page, card and button radius, a button gradient painted over the solid `accent` (which Outlook shows), web font stylesheets as a bonus, and `dark` colors that switch the mail to `color-scheme: light dark` for the clients that honor it. New blocks: `items` (rows with a title, a line, a quote and a text link) and a level-2 `heading`; `button` can print its link written out with `fallbackText`. Every new text is escaped, every new link passes `safeUrl`, and a theme value that could close a style is refused. A mail that passes none of it looks as before.

## 0.3.4

### Patch Changes

- Updated dependencies [28bdf3b]
  - @tropicalhub/kit-queue@0.3.0

## 0.3.3

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.
- c7ecb73: README: a Performance section with measured numbers (throughput, latency or per-call overhead, and gzip size), the machine, the command to reproduce and the limits of each number.
- Updated dependencies [4a84d75]
- Updated dependencies [c7ecb73]
  - @tropicalhub/kit-queue@0.2.4

## 0.3.2

### Patch Changes

- more precise skills and docs
- Updated dependencies
  - @tropicalhub/kit-queue@0.2.3

## 0.3.1

### Patch Changes

- Ship agent skills inside the package (`skills/<name>/SKILL.md`, installed by `bunx th-skills install` from `@tropicalhub/skills`) and add a "For AI agents" section to the README.
- More precise skills: examples import modules without the `.ts` extension, show where each import comes from, and cover the test setup (DOM, shared fake clock, invalid output, replay).
- Updated dependencies
  - @tropicalhub/kit-queue@0.2.2

## 0.3.0

### Minor Changes

- Add `createHubspotTransactionalProvider`: send through HubSpot transactional email by changing only the provider passed to `createMailer`. Templates map to published HubSpot emails (`emailIds`, props become `customProperties`) or use one envelope email that prints the kit-rendered subject and body (`envelopeEmailId`). `MailMessage` gains an optional `template` field and `MailProvider` an optional `assertTemplates` boot check, so a template without an email id fails at startup. Attachments are refused with a permanent error, several recipients become one send each, and `idempotencyKey` becomes a stable `sendId`.

## 0.2.1

### Patch Changes

- New README and metadata
- Updated dependencies
  - @tropicalhub/kit-queue@0.2.1

## 0.2.0

### Minor Changes

- Gaps found while adopting the kit in a real project; no breaking change.

  - `unsubscribeHeaders(url, { allowInsecure })` and `createMailer({ allowInsecureUnsubscribe })` accept `http` links for development and E2E (default stays https only).
  - Templates render with a per-recipient context: `defineMailTemplate({ render: (props, context) => ... })`, `context.unsubscribeUrl` is set for opt-out templates, so the footer can print the same signed link that goes in the headers. Rendering now happens after recipient filtering and suppression (skipped mails are not rendered).
  - `SendMailInput.attachments` reaches the provider, also through the queue (stored as base64 in the payload).
  - `createUnsubscribeSigner(secret, { minSecretLength })`, default 16, documented; the error names the configured length.

### Patch Changes

- Updated dependencies
  - @tropicalhub/kit-queue@0.2.0
