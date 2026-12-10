# Providers, unsubscribe and delivery details for @tropicalhub/kit-mail

## Error model

`MailDeliveryError` has `kind` (`"retryable" | "permanent"`), `retryable`, `status` and `retryAfterMs`. The message holds a code and the status (`mail_provider_http_503`), never the provider body (it can echo the address).

- Retryable: network failure or timeout (`mail_provider_unreachable`), 408, 409, 425, 429, 5xx. `Retry-After` is honored, capped at 1 hour.
- Permanent: every other 4xx (invalid key, unverified sender domain, rejected address). The mailer turns it into `PermanentJobError`: the job dies at once, attempts left or not.
- A custom provider should throw `MailDeliveryError` so the queue knows what to do.

## Resend (or compatible)

```ts
const apiKey = process.env.RESEND_API_KEY;
if (!apiKey) throw new Error("RESEND_API_KEY is required");
const provider = createResendProvider({ apiKey, timeoutMs: 15_000 });
```

`baseUrl` points to a compatible API. The attachment payload sent to Resend carries `filename` and base64 `content`; the content type is not sent. The sender domain must be verified in the Resend dashboard (DNS records published) before real sends work.

## HubSpot transactional

```ts
const accessToken = process.env.HUBSPOT_ACCESS_TOKEN;
if (!accessToken) throw new Error("HUBSPOT_ACCESS_TOKEN is required");
const provider = createHubspotTransactionalProvider({
  accessToken,
  emailIds: { receipt: 4126643121 },
});
```

- Needs the `transactional-email` scope on a private app and the transactional email add-on in the portal. A 403 with `MISSING_SCOPES` says so in the error.
- `emailIds` maps template key to a published transactional email; props become `{{ custom.<name> }}` and must be flat (text, number, boolean, date) or the send fails with `hubspot_prop_not_flat`. The HubSpot email owns the layout. `envelopeEmailId` instead uses one email that prints `{{ custom.subject }}`, `{{ custom.html }}`, `{{ custom.text }}`.
- A template without an id makes `createMailer` fail at boot (`assertTemplates`).
- Calling `provider.send` directly (without the mailer) needs `message.template = { key, props }` or an `envelopeEmailId`, or it throws `hubspot_email_id_missing`.
- Attachments are refused (`hubspot_attachments_unsupported`). Several recipients become one send each. The dedupe key (`sendId`) is permanent per portal: environments that share a portal need distinct `sendIdNamespace` values, or a staging send can swallow a production one.
- The unsubscribe link of an opt-out mail is available to the HubSpot template as `{{ custom.unsubscribe_url }}`. `headers` and `tags` are not sent.

## Dev provider

`createDevProvider({ smtp: "localhost:1025", outboxDir: ".outbox" })`: hands messages to a local SMTP catcher and/or writes `.html`, `.txt` and `.json` per message. No TLS, no auth, loopback hosts only (`localhost`, `127.0.0.1`, `::1`); any other host throws at boot. Without `smtp` and `outboxDir` it throws at boot.

## Unsubscribe page (consumer side)

```ts
import { createUnsubscribeSigner } from "@tropicalhub/kit-mail";

const secret = process.env.UNSUBSCRIBE_SECRET;
if (!secret) throw new Error("UNSUBSCRIBE_SECRET is required");
const signer = createUnsubscribeSigner(secret);

// Same route answers the person's click (GET, show a confirmation) and the mail client's one-click POST.
export async function handleUnsubscribe(
  request: Request,
  save: (address: string, category: string) => Promise<void>,
) {
  const token = new URL(request.url).searchParams.get("t") ?? "";
  const claims = await signer.verify(token); // null for anything tampered or malformed
  if (!claims) return new Response("Invalid link", { status: 400 });
  if (request.method === "POST") await save(claims.address, claims.category);
  return new Response(request.method === "POST" ? "Unsubscribed" : "Confirm to unsubscribe");
}
```

`save` writes your suppression table; your `SuppressionList.isSuppressed(address, { template, category })` reads it. Never change the secret or token format casually: links already in inboxes must keep verifying. Keep `UNSUBSCRIBE_SECRET` identical across instances.

## Tests for suppression and unsubscribe

```ts
import { createMemorySuppressionList } from "@tropicalhub/kit-mail";

const suppression = createMemorySuppressionList();
suppression.add("no@example.com", "marketing"); // add(address) alone suppresses every category
// createMailer({ ..., templates: [news], suppression, unsubscribeUrl: async () => "https://x.test/u?t=1" })
// after processAvailable(): provider.sent excludes no@example.com, and the sent message of another recipient
// has headers "List-Unsubscribe" and "List-Unsubscribe-Post".
```

Assert skipped mails through `onOutcome`: `outcome.status === "succeeded" && outcome.result.status === "skipped"`. Use `provider.attempts` to prove retries reuse the same `idempotencyKey`, and `provider.clear()` between tests.

## Attachments in detail

- Input (`SendMailInput.attachments`): `{ filename, contentType, content: Uint8Array }`.
- Stored in the job payload as `{ filename, contentType, contentBase64 }`; converted back to `Uint8Array` before `provider.send`.
- Providers receive `MailMessage.attachments` as bytes. Large files inflate the jobs table by about a third; prefer a link in the props for big documents.
