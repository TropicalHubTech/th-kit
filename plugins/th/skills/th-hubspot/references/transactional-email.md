# System email through HubSpot

Login code, password reset, confirmation, and notice are **transactional email**. Never use marketing email for this: it depends on subscription and unsubscribe, turns the contact into a marketing contact, and can be blocked by the subscription status. The marketing single-send API has the same consequence; it does not work for system email.

## 1. Before writing code: what the portal needs to have

Confirm the four items, in this order, and tell the user what remained unconfirmed.

1. **Transactional email add-on** (an add-on to Marketing Hub Professional or Enterprise, purchased by the client from HubSpot; price not confirmed, the client confirms it with HubSpot). Without it, the API returns a missing scope even with the scope checked in the app. On screen, under `Marketing > E-mail > Criar e-mail` (create email), the "Transactional" subscription type exists only with the add-on.
2. **`transactional-email` scope** on the private app or key. Checking the scope in the list does not prove it applies: test with a real call (item 2).
3. **Authenticated sending domain** (DKIM and SPF) and the sender the client wants shown. The choice of sender and domain is the client's.
4. **Template and email published** (items 4 and 5) and the email's numeric id in an environment variable.

Documentation to read before stating anything to the client: the transactional email page in the knowledge base and the single-send guide in the developer documentation. Price and rules change; cite them as "confirmar com o HubSpot" (confirm with HubSpot).

## 2. Scope test without sending anything

Two calls, read-only or harmless, with the token the code will use:

- `GET /marketing/v3/transactional/smtp-tokens`
- `POST /marketing/transactional/<version>/single-email/send` with a nonexistent `emailId` and a recipient on an invalid domain (`.invalid`).

A `403` result with `MISSING_SCOPES` and `requiredGranularScopes: ["transactional-email"]`: missing scope **or** add-on not purchased. Any other error (email not found, invalid recipient) means scope and add-on are correct. If the scope is already saved in the app and the 403 persists for a few minutes, the likely cause is the add-on: stop trying and take it to the user. A working marketing scope (listing emails returns 200) does not prove transactional.

## 3. Sending in code

- Endpoint: `POST https://api.hubapi.com/marketing/transactional/<dated version>/single-email/send`, scope `transactional-email`. Use the documented dated version; the legacy route `/marketing/v3/transactional/single-email/send` still exists. Asynchronous response with a `statusId`, which you can query at `GET /marketing/v3/email/send-statuses/<statusId>`.
- Body: `emailId` (integer), `message` (`to` and a `sendId`), `customProperties` (map of keys to text or number values), and empty `contactProperties`. Some versions require `cc`, `bcc`, and `replyTo` as empty lists: follow the schema of the chosen version.
- **New `sendId` on each attempt** (UUID): a repeated `sendId` makes HubSpot discard a legitimate resend.
- **Never send `contactProperties`** with personal data: whatever goes there is saved on the contact. Only `customProperties`, which exist only to render the template.
- Short timeout (about 10 s). A typed error that carries **only the HTTP status**: the error body may echo the recipient's address.
- Whoever requests the email (login, recovery) gets an identical response whether or not the address exists, and the send runs after the response. A send failure becomes a log warning without email, code, or token; 429 and 5xx are transient.
- Architecture: a send interface with implementations swappable by environment variable (console for development, HubSpot for production); production refuses to start without the real provider and without the email id; variables validated at startup. Test with an injected `fetch`, without network, covering URL, method, headers, body, unique `sendId`, no personal data in logs, and a failure that does not leak to the user.

## 4. HTML template (Design Manager)

Details and skeleton in `email-html-template.md` (in this same folder). Points that break the upload or the result:

- The initial comment `templateType: email` with `label` is mandatory.
- The portal validator requires in the footer the company name and address (street, city, and state) through the site settings variables and an unsubscribe tag, even for a template that will be transactional.
- Send variables come in as `{{ custom.<key> }}`, with the same key used in `customProperties`.
- Look with the colors, logo, and corner radius of the client's design system; tables and inline CSS; logo as a public PNG (SVG does not render in several email clients).

## 5. Step by step through the CLI

1. **Logo:** `hs filemanager upload <file> <file-name-at-destination> --account <account>`. The second argument is the **destination file path, not a folder**: if it is just a folder name, HubSpot creates a file with that name at the root. A file inside a newly created folder may return 404 on the CDN for a while; upload to the root or wait. Use the URL only after `curl -I` returns 200. The file needs public access.
2. **Template:** `hs cms upload <file.html> /<folder>/email-templates/<name>.html --account <account>`. If a required tag is missing, the upload fails with the list of what is missing.
3. **Email draft:** `POST /marketing/v3/emails` with `name`, `subject`, `language`, `from`, `emailTemplateMode: DESIGN_MANAGER`, and `content.templatePath`. **The API always creates a regular batch email**: `isTransactional` and `subcategory` sent on creation are ignored, and a `PATCH` does not change the type either.
4. **Transactional type and publishing: on screen only.** Open the draft, choose the "Transactional" subscription type (requires the add-on), and publish. The email id is the `id` field of the response, and the same number that appears in the editor URL.
5. Save the id in `<NAME>_EMAIL_ID` in the environment, not in the code.

Everything the CLI creates in the client's portal (file, template, draft) is new and is recorded in the delivery, with id and path; if it was created by mistake and is yours, delete it by id. Never delete or change what you did not create.

## 6. Browser

Only for the step that neither the CLI nor the API does. HubSpot's creation dialogs do not appear in the accessibility tree, and screenshots can time out when the renderer is heavy. Reading page text usually works. After two or three failures, stop and hand the user the exact step to do on screen, instead of insisting.

## 7. Alternatives without the add-on

Present the client with the options, with the cost and consequence of each, and your recommendation; the decision is theirs: buy the add-on (keeps everything inside HubSpot and the already authenticated domain), HubSpot's SMTP API (also depends on the add-on), or an external sending service (for example SES, Resend, or Postmark) with the client's domain authenticated. With an external service the HTML template is the same; only the provider behind the send interface changes.

## 8. Testing and delivery

- Never send a real email to third parties to test. A real send goes only to the user running the session, with authorization, to check sender, inbox (and spam), rendering on the phone, and `send-statuses`.
- In the delivery, say what was proven (scope test, validated upload, logo URL 200, send tests) and what depends on the screen or on a purchase.
- Diagnosis of symptoms in `email-diagnosis.md` (in this same folder).
