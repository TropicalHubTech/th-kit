# @tropicalhubtech/kit-mail

## 0.2.0

### Minor Changes

- Gaps found while adopting the kit in a real project; no breaking change.

  - `unsubscribeHeaders(url, { allowInsecure })` and `createMailer({ allowInsecureUnsubscribe })` accept `http` links for development and E2E (default stays https only).
  - Templates render with a per-recipient context: `defineMailTemplate({ render: (props, context) => ... })`, `context.unsubscribeUrl` is set for opt-out templates, so the footer can print the same signed link that goes in the headers. Rendering now happens after recipient filtering and suppression (skipped mails are not rendered).
  - `SendMailInput.attachments` reaches the provider, also through the queue (stored as base64 in the payload).
  - `createUnsubscribeSigner(secret, { minSecretLength })`, default 16, documented; the error names the configured length.

### Patch Changes

- Updated dependencies
  - @tropicalhubtech/kit-queue@0.2.0
