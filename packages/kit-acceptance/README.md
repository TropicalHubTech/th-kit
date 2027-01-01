<div align="center">

# ✅ @tropicalhub/kit-acceptance

**One declaration per delivery or demand: where it came from, what the review checks, how values compare before and after, and the recorded accepted-or-changes answer. The base owns the shape and the rules; the application owns the theme, the data and the destination.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-acceptance?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-acceptance)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-acceptance?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-acceptance)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-acceptance)

</div>

---

## ✨ Why

- 🧾 **The package is the declaration.** A JSON file (or one object) says what was delivered, where the demand came from, the prepared checks, the prepared links, the before-and-after table and the evidence. A second demand is another package; the base does not change.
- 🙋 **The reviewer only judges.** The package is ready when the scenario is prepared and tested by us: the reviewer opens the exact link, sees the result and approves or requests changes. A step is a check already performed (`status`, `observed`), never an instruction to create records, add items or compare environments. A page that asks the reviewer to operate is a defect.
- 🌱 **Not everything is a ticket.** `origin` names the email thread, call, Slack conversation, task or ticket that started the demand. The base keeps that reference opaque, so any source enters the same flow.
- ✅ **One decision, recorded.** The reviewer marks accepted or requests changes with a reason; every answer is kept with who, when and for which version.
- 🔒 **Approval tied to the version.** Publish what is under review and an earlier approval stops holding, without being erased; answers given at once have one defined outcome.
- 🧩 **Any delivery shape.** After the review steps, `sections` carries ordered blocks: text with tone, list, table, metrics, code, diff (dry-run before and after), media (screenshots, videos or files) and `custom` blocks registered by the application. A rule change, a data report, an API dry-run, a document layout or a screen tour use the same package format.
- 🔌 **Any origin, any destination, one interface.** Core has no framework and no dependency; the Postgres store, the HubSpot record store (tickets, deals, contacts, companies or custom objects), the directory loader, the in-memory fake and the conformance suite are subpaths you import.
- 🛡️ **Safe links by construction.** The parser refuses `javascript:`, protocol-relative and non-https links, and tells every problem with the path to fix.
- 🔐 **Preview access per pull request.** One code per preview scope, stable across commits and different for every scope, derived from a server secret; the reviewer types it on the access screen and gets a short signed cookie for the page and the decision API. An application where the reviewer is already signed in sends a one-minute signed pass instead.
- 🌎 **Words stay in the application.** The input check returns codes and the note labels are configurable, so every project localizes its screen and its notes without forking the base.

## 📦 Install

```bash
bun add @tropicalhub/kit-acceptance @tropicalhub/kit-hubspot
```

## 🚀 Quick start

Declare a package file at `acceptance/pricing.json`:

```json
{
  "slug": "pricing",
  "title": "Price review",
  "summary": "Compare current and new prices before accepting.",
  "origin": {
    "kind": "call",
    "reference": "call-pricing-2026-12",
    "url": "https://example.com/calls/1"
  },
  "approvalTarget": { "recordId": "123456789", "objectType": "deals" },
  "links": [
    {
      "label": "Open the sample deal",
      "href": "/deals/123",
      "description": "Quotation tab with the new price already calculated."
    }
  ],
  "steps": [
    {
      "title": "New price is applied to the sample",
      "description": "Ran the sample deal in the test environment.",
      "expected": "Only interstate items change.",
      "observed": "Interstate line changed from 300.00 to 276.00; intrastate line unchanged.",
      "status": "passed",
      "href": "/deals/123"
    }
  ],
  "comparison": {
    "columns": ["Deal", "Before", "After"],
    "rows": [["D-1", "100.00", "104.00"]]
  },
  "sections": [
    {
      "type": "text",
      "title": "Risk",
      "body": "Only interstate deals change.",
      "tone": "warning"
    }
  ],
  "evidence": ["Unit tests pass."]
}
```

`origin.kind` is whatever the application uses (`ticket`, `email`, `call`, `slack`, `ops`, `internal`, ...); `reference` is the thread, call, conversation or task identifier. `approvalTarget.objectType` is optional and tells a multi-object store such as HubSpot where the decision is recorded.

## 🧱 Sections

`comparison` stays as the shorthand for the principal before-and-after table. `sections` adds up to 20 ordered blocks of any mix, so the application renders one page for every kind of delivery:

| `type`    | Fields                                                                                        |
| --------- | --------------------------------------------------------------------------------------------- |
| `text`    | `title?`, `body`, `tone?` (`neutral`, `info`, `warning`, `danger`, `success`)                 |
| `list`    | `title?`, `items`, `ordered?`                                                                 |
| `table`   | `title?`, `description?`, `columns`, `rows`, `note?`                                          |
| `metrics` | `title?`, `description?`, `items: [{ label, value, note? }]`                                  |
| `code`    | `title?`, `description?`, `language?`, `code`, `note?`                                        |
| `diff`    | `title?`, `description?`, `language?`, `before`, `after`, `note?`                             |
| `media`   | `title?`, `description?`, `items: [{ src, alt, caption?, href?, kind? }]`, `note?`            |
| `custom`  | `kind`, `title?`, `description?`, `data` (any JSON value, up to 50,000 serialized characters) |

- `media` items accept relative paths or `https://` for `src` and `href`; `kind` is `image`, `video` or `file`; `alt` is required.
- `custom` is the escape hatch: the base checks the `kind` slug and that `data` is bounded JSON; the application registers the renderer for each `kind` and owns its shape.
- Every table-like block (including `comparison`) has 2 to 12 columns and 1 to 500 rows; cells are text or finite numbers.
- `text.body` is up to 8,000 characters; `code.code` and each side of a `diff` are up to 20,000/12,000 characters; `list` has up to 100 items; `metrics` up to 30; `media` up to 20.

Server code reads the directory and records or reads the answer:

```ts
import {
  listAcceptancePackageFiles,
  readAcceptancePackageFile,
} from "@tropicalhub/kit-acceptance/node";
import { createHubspotAcceptanceStore } from "@tropicalhub/kit-acceptance/hubspot";
import { createHubspot } from "@tropicalhub/kit-hubspot";

const packages = listAcceptancePackageFiles("acceptance");
const pricing = readAcceptancePackageFile("pricing", "acceptance");

const hubspot = createHubspot({ token: () => process.env.HUBSPOT_SERVICE_KEY ?? "" });
const store = createHubspotAcceptanceStore(hubspot, {
  labels: { timeZone: "America/Sao_Paulo" },
});

const answer = await store.latest({
  slug: pricing!.slug,
  recordId: pricing!.approvalTarget.recordId,
  objectType: pricing!.approvalTarget.objectType,
});
```

Check an answer before recording it. Pass the package `reviewers` list when the screen offers the client's people instead of a free-text name; anyone outside it is refused with `reviewer_not_allowed`:

```ts
import { validateAcceptanceDecisionInput } from "@tropicalhub/kit-acceptance";

const parsed = validateAcceptanceDecisionInput(
  {
    decision: "changes_requested",
    reviewer: "Ada Lovelace",
    comment: "Fix the tax column on line 2.",
  },
  { reviewers: pricing.reviewers },
);
if (!parsed.ok) showFieldErrors(parsed.fieldErrors); // codes, localized by the screen
```

## 🔒 Approval tied to a version

`createPostgresAcceptanceStore` (and the memory store, for tests) keeps every answer and knows which version is under review. The tables are in `sql/acceptance.sql`, shipped in the package and idempotent: add it to your migrations.

```ts
import {
  validateAcceptanceDecisionInput,
  AcceptanceConflictError,
} from "@tropicalhub/kit-acceptance";
import { createPostgresAcceptanceStore } from "@tropicalhub/kit-acceptance/postgres";

const store = createPostgresAcceptanceStore(new Bun.SQL(process.env.DATABASE_URL ?? ""));
const target = { slug: "pricing", recordId: "123456789" };

// The delivery is ready, or changed: put its version under review.
await store.publish(target, { version: "42", commit: "abc1234" });

// Draw the screen from this, and keep `published` and `answers` with the form.
const review = await store.review(target); // { status: "pending", published, answer: null, answers: 0 }

// `shown` is what the form carried back from the review that drew it: `published` and `answers`.
const parsed = validateAcceptanceDecisionInput({
  decision: form.decision,
  comment: form.comment,
  reviewer: signedInPerson.name, // from your session, not from the request body
});
if (parsed.ok) {
  try {
    await store.record({
      ...target,
      ...parsed.value,
      ...shown.published, // the version and commit on screen, not what is published now
      seenAnswers: shown.answers,
    });
  } catch (error) {
    if (!(error instanceof AcceptanceConflictError)) throw error;
    redraw(error.review, error.code); // nothing was recorded
  }
}

const history = await store.history(target); // oldest first
```

| Situation                                                      | Result                                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| A version or commit other than the published one is published  | `review` is `pending` and `latest` is `null`; the earlier answers stay in `history`                        |
| The same version and commit are published again                | nothing changes                                                                                            |
| An earlier version comes back (a rollback)                     | it needs an answer again                                                                                   |
| An answer names a replaced version, or none                    | refused with `version_changed`; nothing is recorded                                                        |
| A request for changes, even after an approval                  | recorded; `review` is `changes_requested`                                                                  |
| An approval over a request for changes the screen did not show | refused with `changes_requested_unseen`; with `seenAnswers` covering that request it is recorded           |
| Approval and request for changes at the same time              | `changes_requested`, whichever arrives first                                                               |
| Nothing published yet                                          | `review` is `pending`; `record` and `latest` behave as in any store, and those answers stop counting later |

Silence is never an approval: only an answer given to the published version makes `review` say `approved`.

To move your own records together with an answer, build the store on your transaction; it is kept or lost with it:

```ts
await sql.begin(async (tx) => {
  await createPostgresAcceptanceStore(tx).record(answer);
  await tx`UPDATE orders SET status = 'accepted' WHERE id = ${orderId}`;
});
```

A delivery is `slug`, `objectType` and `recordId`, with no tenant column: use record ids that are unique across your organizations and check, before calling the store, that the person may read or answer that record.

## 🚪 Opening a preview for a signed-in reviewer

When the reviewer is already signed in to your application, it can send them into the preview without the access code. The application keeps the server secret; the preview of a scope holds only the pass key of that scope (`deriveAcceptancePassKey(secret, scope)`) next to the code hash it already has.

```ts
import { createAcceptancePass, deriveAcceptancePassKey } from "@tropicalhub/kit-acceptance/access";

// Application, on the click, after checking that this person may review this delivery:
const pass = createAcceptancePass({
  key: deriveAcceptancePassKey(secret, "pr-123"),
  scope: "pr-123",
  slug: "pricing",
  destination: "https://preview.example.com/deals/123", // from the package links, never from the request
  nowSeconds: Math.floor(Date.now() / 1000),
});
// Answer with a form that posts `pass` to https://preview.example.com/acceptance/enter.
```

```ts
import {
  createAcceptanceAccessSession,
  verifyAcceptancePass,
  ACCEPTANCE_ACCESS_COOKIE,
  ACCEPTANCE_ACCESS_SESSION_TTL_SECONDS,
} from "@tropicalhub/kit-acceptance/access";

// Preview, POST /acceptance/enter:
const nowSeconds = Math.floor(Date.now() / 1000);
const pass = verifyAcceptancePass(String((await request.formData()).get("pass") ?? ""), {
  key: process.env.ACCEPTANCE_PASS_KEY ?? "",
  scope, // of this preview
  origin, // of this preview
  nowSeconds,
});
if (!pass) return Response.redirect(new URL("/acceptance", origin).href, 303); // the code screen
const session = createAcceptanceAccessSession({ scope, expectedHash, nowSeconds });
return new Response(null, {
  status: 303,
  headers: {
    location: pass.destination,
    "set-cookie": `${ACCEPTANCE_ACCESS_COOKIE}=${session}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ACCEPTANCE_ACCESS_SESSION_TTL_SECONDS}`,
  },
});
```

- A pass lives 60 seconds by default and at most 5 minutes, names one package and one full address, and is accepted only for the scope and origin it was signed for. It is signed, not encrypted: put no personal data in the address.
- Send it in the body of a `POST`, never in the URL. Until it expires the same pass can be sent again; to accept each once, remember `pass.id` until `pass.expiresAt` and refuse a repeat.
- Open the preview as a page of its own (same tab or a new one). Inside an `<iframe>` of another site the `SameSite=Lax` cookie is not sent.
- The code screen stays for whoever arrives without a pass.

## 🧩 Subpaths

| Import                                 | For                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `@tropicalhub/kit-acceptance`          | package parser, decision input check, note format/parse, `AcceptanceDecisionStore`, memory store        |
| `@tropicalhub/kit-acceptance/node`     | `readAcceptancePackageFile`, `listAcceptancePackageFiles`, `parseAcceptancePackageJson`                 |
| `@tropicalhub/kit-acceptance/access`   | per-preview access code derivation, hash check, signed access session and signed-in pass                |
| `@tropicalhub/kit-acceptance/postgres` | `createPostgresAcceptanceStore`, with history and versions (`sql/acceptance.sql`)                       |
| `@tropicalhub/kit-acceptance/hubspot`  | `createHubspotAcceptanceStore` over notes of any CRM record type on a `kit-hubspot` client              |
| `@tropicalhub/kit-acceptance/testing`  | `runAcceptanceStoreConformance`, `runAcceptanceHistoryConformance`, `runAcceptanceVersionedConformance` |

## 🗂️ What the application declares

1. The package files: `acceptance/<slug>.json`, one per delivery or demand. The file name is `slug`.
2. `origin`: where the demand came from (a ticket, email, call, Slack conversation, task or other source) and its reference.
3. `approvalTarget.recordId` and optional `objectType`: the destination record that receives the answer. With the HubSpot store it is a ticket, deal, contact, company or custom object id; another store can address its own demand record.
4. The screen: theme, logo, labels and the decision form; the base does not ship visual components, so every project keeps its own design system. Show the prepared links and checks first, keep the decision prominent, prefill the reviewer when there is one and ask for a comment only on a change request.
   - Protect the preview with one code per preview scope: derive it from a server secret and the scope (`deriveAcceptanceAccessCode`), post it in the pull request for the team to send, gate the page and the decision API, and keep a signed `httpOnly` cookie after the reviewer types it (`createAcceptanceAccessSession`). Never put the code in a URL; fail closed in a deployed preview when the secret or hash is missing.
5. The store: `createPostgresAcceptanceStore`, `createHubspotAcceptanceStore` or an implementation of `AcceptanceDecisionStore`, `AcceptanceHistoryStore` or `AcceptanceVersionedStore` backed by its own system.
6. The note labels when the notes are not in English; pass the same labels when formatting and parsing.

## 🧠 Rules the base keeps

- `slug` is lowercase letters, digits and hyphens, 1 to 80 characters, and equals the file name.
- `origin` is required: `kind` (lowercase letters, digits, hyphens and underscores), non-empty `reference`, optional safe `url`.
- `steps` has 1 to 12 prepared checks: `expected` is required, `status` is `passed`, `attention` or `pending` (omitted means passed on the screen), and `observed` records what the test environment showed. `links` describes the prepared scenarios (`description` says what opens and what to look at there). Links are relative (`/path`) or `https://`.
- The reviewer only judges: run the check and leave the scenario ready, use a safe demo or `media` when test data cannot be created, and show changed values as numbers in `comparison`, `table` or `metrics`.
- `comparison` and table-like sections have 2 to 12 columns and 1 to 500 rows; values are text or finite numbers.
- `sections` has at most 20 blocks; unknown `type` values and unsafe media links are refused with the path to fix.
- A decision is `approved` or `changes_requested`; the reviewer has at least 2 characters; changes need a reason. With a `reviewers` list from the package, the reviewer must be one of those names (checked without case or surrounding spaces).
- The note marker is `[acceptance:<slug>]`; notes of other packages and other integrations on the same record are ignored.
- The latest answer is the one with the newest `recordedAt`; the store returns `null` before the first answer. On a published delivery only answers to the published version count.
- `history` returns every answer, oldest first. The HubSpot store has history and no versions: compare `latest().version` with the version on screen.
- `recordId`, `objectType` and `slug` isolate answers: two packages sharing one record never read each other's decision.

## 🏎️ Performance

Size (gzip, minified, tree-shaken):

| Entry                         | Gzip                                                                    |
| ----------------------------- | ----------------------------------------------------------------------- |
| `@tropicalhub/kit-acceptance` | <!-- bench:size.sizes.kit-acceptance.gzipBytes /1000 -->5.6 KB          |
| `/access`                     | <!-- bench:size.sizes.kit-acceptance/access.gzipBytes /1000 -->1.6 KB   |
| `/hubspot`                    | <!-- bench:size.sizes.kit-acceptance/hubspot.gzipBytes /1000 -->1.8 KB  |
| `/postgres`                   | <!-- bench:size.sizes.kit-acceptance/postgres.gzipBytes /1000 -->1.8 KB |

## 🤖 For coding agents

The package ships `AGENTS.md`, `llms.txt` and a skill in `skills/tropicalhub-kit-acceptance/`. Install the skills of every `@tropicalhub` package with `bunx @tropicalhub/skills install`.

## 📄 License

MIT
