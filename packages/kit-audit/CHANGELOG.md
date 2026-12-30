# @tropicalhub/kit-audit

## 1.1.2

### Patch Changes

- 989343d: The React entry points start with the `"use client"` directive so Next.js App Router components can import the hooks directly from the package subpath.

## 1.1.1

### Patch Changes

- 9d6b95a: `createAuditRouteHandler` refuses a body whose declared size is over the limit before reading it. The NDJSON file transport counts bytes when it decides to rotate, so accented text no longer passes `maxBytes`.

## 1.1.0

### Minor Changes

- cfeebd9: The CNPJ issued since July 2026 may have letters (`12.ABC.345/01DE-35`), and the default redactor only knew the one made of digits, so the new ones reached the destination. Both are now redacted, with the check digits verified, and `isValidCnpj` accepts both.
- 3227bcb: Personal data in a path escaped the default redaction when the address carried it percent-encoded, as `encodeURIComponent` writes it: `/people/ana%40example.com` or an escaped phone reached the destination as it was. The path is now read decoded, in the request, resource and navigation lines. The navigation lines also mask opaque segments (`/reset/<token>` is written `/reset/:opaque`), as the request lines already did; `request.maskOpaquePaths: false` keeps both as they came. An e-mail with accents is hidden whole, and the e-mail pattern no longer takes seconds on a very long word without `@`. New: `recordablePath`. Nothing to change in the application.
- d7f040a: The default redactor knew e-mails, phones and Brazilian documents, but not secrets, so the text of an error could carry one to the destination against the rule that a token, a password and a query are never recorded: `Failed to fetch https://user:pw@host/x?token=...` was written whole. An address inside any text now loses its user, query, hash and opaque segments, and `Bearer` credentials, signed tokens, keys with a known prefix and the value of `password=`, `"token":` and the like become `[segredo]`. New option `secret` in `createTextRedactor` (default on; `secret: false` keeps what it was) and its placeholder. An application with its own `sanitizeText` is not affected.

### Patch Changes

- 88384e3: Leaving a screen with more than 64 KiB waiting no longer loses the rest: what the browser refuses to take on the way out is sent again as a normal request while the page is still open. When the page itself closes, the 64 KiB of the browser still apply.
- b118494: A forced `finalize` (page closing, `stop()`, a server session released) sent one batch of up to 120 events and threw the rest of the buffer away without a line that said so; after a while offline up to 400 events wait there. All of them now leave, in as many batches as needed: at once where there is a beacon, one after the other where there is not, since the destination drops an order number lower than the last it has. A browser still accepts about 64 KiB on the way out. Nothing to change in the application.
- e11a537: `captureOutgoingFetch` read the method only from the second argument, so `fetch(new Request(url, { method: "DELETE" }))` counted as a read: a write that worked never entered the record, and one that failed was written as `GET`. The method of the `Request` is now used, as `fetch` itself does. Nothing to change in the application.
- dd15ba5: With the device group `correlation` on, a call written as `fetch("/api/orders")` never found its own timing, which the browser names with the full address: the minute lines had no server nor device time (`srv*`, `dev*`) and the verdict of the bottleneck stayed indeterminate for almost every application. The addresses are now compared in full and without the hash. Nothing to change in the application.
- b61486d: On the server, the timer that sends a batch ran inside the request that had set it, so with `captureOutgoingFetch` on, a destination that delivers through `fetch` was recorded as a call of that request; that line made another batch, which was recorded too, without end. The transport now runs outside the request: only the calls of the application enter the record. Nothing to change in the application.
- f094970: An `ignoreUrl` that threw (an address it could not parse, for instance) made `XMLHttpRequest.send` throw into the application, so the call was never made; with `fetch` it already went through. The call now goes on and is only left out of the record.

## 1.0.0

### Major Changes

- First release. The ten `@tropicalhub/audit-*` packages in one, with a subpath for each environment: the same options, batches and stored records as `audit-core` 0.5.2, `audit-browser` 0.6.1, `audit-react` 0.2.4, `audit-solid` 0.5.4, `audit-node` 0.1.9, `audit-next` 0.1.9, `audit-transport-hubspot` 0.3.3, `audit-transport-file` 0.1.9, `audit-transport-otel` 0.2.4 and `audit-cli` 0.6.4. Frameworks and OpenTelemetry are optional peers, one `AUDIT_VERSION` takes the place of the three version constants, and `th-audit guide` shows one guide per area. What to change in a project: `skills/tropicalhub-kit-audit/references/migration.md`.
