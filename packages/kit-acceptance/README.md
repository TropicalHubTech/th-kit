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
- ✅ **One decision, recorded.** The reviewer marks accepted or requests changes with a reason; the store keeps the latest answer and the note carries the app version and commit.
- 🧩 **Any delivery shape.** After the review steps, `sections` carries ordered blocks: text with tone, list, table, metrics, code, diff (dry-run before and after), media (screenshots, videos or files) and `custom` blocks registered by the application. A rule change, a data report, an API dry-run, a document layout or a screen tour use the same package format.
- 🔌 **Any origin, any destination, one interface.** Core has no framework and no dependency; the HubSpot record store (tickets, deals, contacts, companies or custom objects), the directory loader, the in-memory fake and the conformance suite are subpaths you import.
- 🛡️ **Safe links by construction.** The parser refuses `javascript:`, protocol-relative and non-https links, and tells every problem with the path to fix.
- 🔐 **Preview access per pull request.** One code per preview scope, stable across commits and different for every scope, derived from a server secret; the reviewer types it on the access screen and gets a short signed cookie for the page and the decision API.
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

## 🧩 Subpaths

| Import                                | For                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@tropicalhub/kit-acceptance`         | package parser, decision input check, note format/parse, `AcceptanceDecisionStore`, memory store |
| `@tropicalhub/kit-acceptance/node`    | `readAcceptancePackageFile`, `listAcceptancePackageFiles`, `parseAcceptancePackageJson`          |
| `@tropicalhub/kit-acceptance/access`  | per-preview access code derivation, hash check and signed access session                         |
| `@tropicalhub/kit-acceptance/hubspot` | `createHubspotAcceptanceStore` over notes of any CRM record type on a `kit-hubspot` client       |
| `@tropicalhub/kit-acceptance/testing` | `runAcceptanceStoreConformance(name, setup)`                                                     |

## 🗂️ What the application declares

1. The package files: `acceptance/<slug>.json`, one per delivery or demand. The file name is `slug`.
2. `origin`: where the demand came from (a ticket, email, call, Slack conversation, task or other source) and its reference.
3. `approvalTarget.recordId` and optional `objectType`: the destination record that receives the answer. With the HubSpot store it is a ticket, deal, contact, company or custom object id; another store can address its own demand record.
4. The screen: theme, logo, labels and the decision form; the base does not ship visual components, so every project keeps its own design system. Show the prepared links and checks first, keep the decision prominent, prefill the reviewer when there is one and ask for a comment only on a change request.
   - Protect the preview with one code per preview scope: derive it from a server secret and the scope (`deriveAcceptanceAccessCode`), post it in the pull request for the team to send, gate the page and the decision API, and keep a signed `httpOnly` cookie after the reviewer types it (`createAcceptanceAccessSession`). Never put the code in a URL; fail closed in a deployed preview when the secret or hash is missing.
5. The store: `createHubspotAcceptanceStore` or an implementation of `AcceptanceDecisionStore` backed by its own system.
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
- The latest answer is the one with the newest `recordedAt`; the store returns `null` before the first answer.
- `recordId`, `objectType` and `slug` isolate answers: two packages sharing one record never read each other's decision.

## 🏎️ Performance

Size (gzip, minified, tree-shaken):

| Entry                         | Gzip                                                                   |
| ----------------------------- | ---------------------------------------------------------------------- |
| `@tropicalhub/kit-acceptance` | <!-- bench:size.sizes.kit-acceptance.gzipBytes /1000 -->4.9 KB         |
| `/access`                     | <!-- bench:size.sizes.kit-acceptance/access.gzipBytes /1000 -->0.9 KB  |
| `/hubspot`                    | <!-- bench:size.sizes.kit-acceptance/hubspot.gzipBytes /1000 -->1.8 KB |

## 🤖 For coding agents

The package ships `AGENTS.md`, `llms.txt` and a skill in `skills/tropicalhub-kit-acceptance/`. Install the skills of every `@tropicalhub` package with `bunx @tropicalhub/skills install`.

## 📄 License

MIT
