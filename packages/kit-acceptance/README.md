<div align="center">

# ✅ @tropicalhub/kit-acceptance

**One declaration per delivery: what the review checks, how values compare before and after, and the recorded accepted-or-changes answer. The base owns the shape and the rules; the application owns the theme, the data and the destination.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-acceptance?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-acceptance)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-acceptance?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-acceptance)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-acceptance)

</div>

---

## ✨ Why

- 🧾 **The package is the declaration.** A JSON file (or one object) says what was delivered, the steps to check, the before-and-after table and the evidence. A second demand is another package; the base does not change.
- ✅ **One decision, recorded.** The reviewer marks accepted or requests changes with a reason; the store keeps the latest answer and the note carries the app version and commit.
- 🔌 **Any destination, one interface.** Core has no framework and no dependency; the HubSpot ticket store, the directory loader, the in-memory fake and the conformance suite are subpaths you import.
- 🛡️ **Safe links by construction.** The parser refuses `javascript:`, protocol-relative and non-https links, and tells every problem with the path to fix.
- 🌎 **Words stay in the application.** The input check returns codes and the note labels are configurable, so every project localizes its screen and its notes without forking the base.

## 📦 Install

```bash
bun add @tropicalhub/kit-acceptance @tropicalhub/kit-hubspot
```

## 🚀 Quick start

Declare a package file at `acceptance/pricing.json`:

```json
{
  "ticket": "pricing",
  "title": "Price review",
  "summary": "Compare current and new prices before accepting.",
  "approvalTarget": { "recordId": "123456789" },
  "steps": [
    {
      "title": "Compare the sample",
      "expected": "Only interstate items change.",
      "href": "/deals/123"
    }
  ],
  "comparison": {
    "columns": ["Deal", "Before", "After"],
    "rows": [["D-1", "100.00", "104.00"]]
  },
  "evidence": ["Unit tests pass."]
}
```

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
  ticket: "pricing",
  recordId: pricing!.approvalTarget.recordId,
});
```

Check an answer before recording it:

```ts
import { validateAcceptanceDecisionInput } from "@tropicalhub/kit-acceptance";

const parsed = validateAcceptanceDecisionInput({
  decision: "changes_requested",
  reviewer: "Ada Lovelace",
  comment: "Fix the tax column on line 2.",
});
if (!parsed.ok) showFieldErrors(parsed.fieldErrors); // codes, localized by the screen
```

## 🧩 Subpaths

| Import                                | For                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@tropicalhub/kit-acceptance`         | package parser, decision input check, note format/parse, `AcceptanceDecisionStore`, memory store |
| `@tropicalhub/kit-acceptance/node`    | `readAcceptancePackageFile`, `listAcceptancePackageFiles`, `parseAcceptancePackageJson`          |
| `@tropicalhub/kit-acceptance/hubspot` | `createHubspotAcceptanceStore` over tickets and notes of a `kit-hubspot` client                  |
| `@tropicalhub/kit-acceptance/testing` | `runAcceptanceStoreConformance(name, setup)`                                                     |

## 🗂️ What the application declares

1. The package files: `acceptance/<ticket>.json`, one per delivery. The file name is `ticket`.
2. `approvalTarget.recordId`: the opaque record that receives the answer (a HubSpot ticket id with the HubSpot store).
3. The screen: theme, logo, labels and the decision form; the base does not ship visual components, so every project keeps its own design system.
4. The store: `createHubspotAcceptanceStore` or an implementation of `AcceptanceDecisionStore` backed by its own system.
5. The note labels when the notes are not in English; pass the same labels when formatting and parsing.

## 🧠 Rules the base keeps

- `steps` has 1 to 12 steps, `expected` is required; links are relative (`/path`) or `https://`.
- `comparison` has 2 to 12 columns and 1 to 500 rows; values are text or finite numbers.
- A decision is `approved` or `changes_requested`; the reviewer has at least 2 characters; changes need a reason.
- The note marker is `[acceptance:<ticket>]`; notes of other packages and other integrations on the same record are ignored.
- The latest answer is the one with the newest `recordedAt`; the store returns `null` before the first answer.
- `recordId` and `ticket` isolate answers: two packages sharing one record never read each other's decision.

## 🏎️ Performance

Size (gzip, minified, tree-shaken):

| Entry                         | Gzip                                                                   |
| ----------------------------- | ---------------------------------------------------------------------- |
| `@tropicalhub/kit-acceptance` | <!-- bench:size.sizes.kit-acceptance.gzipBytes /1000 -->3.4 KB         |
| `/hubspot`                    | <!-- bench:size.sizes.kit-acceptance/hubspot.gzipBytes /1000 -->1.7 KB |

## 🤖 For coding agents

The package ships `AGENTS.md`, `llms.txt` and a skill in `skills/tropicalhub-kit-acceptance/`. Install the skills of every `@tropicalhub` package with `bunx @tropicalhub/skills install`.

## 📄 License

MIT
