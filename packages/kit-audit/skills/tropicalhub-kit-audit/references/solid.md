# Solid

`@tropicalhub/kit-audit/solid` opens one audit session per open object in a Solid app, records field changes from your store (the mutation auditor) and leaves a trail when a component crashes.

Needs `solid-js` `^1.9` installed (the peer range is `^1.9.0`; pin the range when you add it). Browser only: on the server nothing starts. Capture of clicks, errors, navigation and `fetch`/XHR comes from `/browser`; this subpath wires it to Solid reactivity, so the options and privacy rules of `browser.md` apply.

## Minimal use

```tsx
import { createHttpTransport } from "@tropicalhub/kit-audit/browser";
import { createAudit } from "@tropicalhub/kit-audit/solid";

declare const params: { id: string };
declare const user: () => { id: string };

export function OrderPage() {
  const audit = createAudit({
    objectId: () => params.id,
    userId: () => user().id, // declared, never verified
    version: "1.0.0",
    transport: (id) => createHttpTransport({ url: `/api/audit/${id}` }),
    subject: (id) => `order ${id}`,
    ignoreUrl: (url) => url.includes("/api/audit/"),
    mutations: {
      fieldLabels: { customerName: "Customer", total: "Total" },
      redactedFields: ["customerName", "customerEmail"],
      redactedScopes: new Set(["customer"]),
    },
  });
  return (
    <button onClick={() => audit()?.record("info", "discount dialog opened")}>Discount</button>
  );
}
```

Call `createAudit` once per screen, under an owner (a component body or `createRoot`). Everything it started stops when the owner is cleaned up.

## `createAudit` options

| Option                                      | Default  | What it does                                                                                                                               |
| ------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `objectId: () => string`                    | required | The open object. A non-empty id starts a session; a different id closes it and opens another; empty audits nothing.                        |
| `userId: () => string`                      | required | Who the screen claims to be. Read at each batch without restarting; never verified.                                                        |
| `version`                                   | required | App version stamped on every batch.                                                                                                        |
| `transport: (objectId) => transport`        | required | The transport of the open object, for example `createHttpTransport`.                                                                       |
| `userName: () => string`                    | none     | Display name, read at each batch. The destination ignores it in production.                                                                |
| `subject: (objectId) => string`             | none     | A phrase about the object, written on the first line.                                                                                      |
| `documentSummary: () => string`             | none     | "Document loaded" text. Each new non-empty value becomes an `open` line, so it can arrive after boot.                                      |
| `mutations`                                 | none     | Configures the field-change auditor (below).                                                                                               |
| `onReady(audit)`                            | none     | Receives the live `BrowserAudit` each time a session starts. A throw in it is swallowed.                                                   |
| every `BrowserAuditOptions` but `sessionId` | -        | `captures`, `sampleRate`, `enabled`, `sanitizeText`, `ignoreUrl`, `request`, `clicks`, `device`, `locale`, `browserLocale`, `correlation`. |

`createAudit` returns an accessor of the live `BrowserAudit`, `undefined` while no session is open. Call it: `audit()?.record(...)`, `audit()?.span(...)`. Only a change of the id restarts the session, so `objectId` must return a stable value. Reopening a screen is a new session; the old one is never erased.

### Provider and hook for deep components

`AuditProvider` takes the same options as props plus `children`, and `useAudit()` returns the same accessor anywhere below it.

```tsx
import { createHttpTransport } from "@tropicalhub/kit-audit/browser";
import { AuditProvider, useAudit } from "@tropicalhub/kit-audit/solid";

declare const params: { id: string };
declare const user: () => { id: string };

function SaveButton() {
  const audit = useAudit();
  return <button onClick={() => audit()?.span("save-order", () => 1)}>Save</button>;
}

export function Screen() {
  return (
    <AuditProvider
      objectId={() => params.id}
      userId={() => user().id}
      version="1.0.0"
      transport={(id) => createHttpTransport({ url: `/api/audit/${id}` })}
    >
      <SaveButton />
    </AuditProvider>
  );
}
```

`useAudit()` outside a provider never throws: it warns once in the console and returns an accessor that reads `undefined`. Do not use it for control flow.

## Field changes (mutation auditor)

`createAudit` installs a mutation auditor in a module-level slot. Configuring `mutations` only configures it; no line appears until your store code calls it. Read `before` as a snapshot taken before the write, because a store shows the new value at once.

```ts
import { activeMutationAuditor } from "@tropicalhub/kit-audit";
import { createStore, produce } from "solid-js/store";

type Order = { id: string; customerName: string; total: number };
const [order, setOrder] = createStore<Order>({ id: "1", customerName: "", total: 0 });

export function patchOrder(patch: Partial<Order>) {
  activeMutationAuditor()?.fieldsUpdate("Header", { ...order }, patch);
  setOrder(produce((draft) => Object.assign(draft, patch)));
}

export function patchLine(item: { id: string; code: string; qty: number }, index: number) {
  activeMutationAuditor()?.itemUpdate({ item, index, patch: { qty: 2 }, redactFields: ["note"] });
}
```

`activeMutationAuditor()` is `null` when no audit is open, hence the `?.`.

| Method                                                       | Use                                                                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `fieldsUpdate(scope, before, patch, source?)`                | Changes to the fields of a scope (a form section). `before` is the object as it was.                               |
| `itemUpdate({ item, index, patch, source?, redactFields? })` | One grid line. `item` needs an `id`; `index` is zero-based. Skips `derivedField` matches.                          |
| `linesAppended(items, existing, source?)`                    | Lines added at the end of `existing`.                                                                              |
| `lineInsertedAfter(afterId, item, existing, source?)`        | One line inserted after an id (at the end when absent).                                                            |
| `linesInsertedBefore(targetId, items, existing, source?)`    | Lines inserted before an id (at the end when absent).                                                              |
| `lineRemoved(itemId, existing, source?)`                     | Call before removing; unknown ids are ignored.                                                                     |
| `linesRemoved(lines, how, source?, reason?)`                 | `lines` are `{ item, index }`; `how` is `"removed"` or `"deleted"`; `reason` is redacted and cut at 40 characters. |
| `documentReplaced(lineCount, source?)`                       | A whole document replaced; only the count is kept.                                                                 |
| `flushAll()`                                                 | Closes pending typing and server-return summaries. The recorder calls it before each batch.                        |

`source` is `"local"` (default, written as `edit` lines) or `"remote"` (a server return, written as `remote` lines). Pass `"remote"` for what the server returned: a recalculation that touches many rows becomes one summary line instead of dozens. `"removida"` and `"excluida"` still work as `how` but are deprecated spellings (a development warning appears once).

### `mutations` keys

| Key              | Meaning                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fieldLabels`    | Human names of fields; an unknown field shows by its key.                                                                                                  |
| `derivedField`   | A `RegExp` for fields the screen recalculates; skipped by `itemUpdate` only.                                                                               |
| `redactedFields` | Keys that hold personal data, in any scope and in `itemUpdate`: the line says only "preenchido" or "vazio".                                                |
| `redactedScopes` | A `Set` of scopes that are personal as a whole; applies to `fieldsUpdate` only.                                                                            |
| `lineFields`     | Names of the item fields the audit reads. Only `code` is used (`{ code: "sku" }`); `description`, `quantity` and `price` are accepted and not written yet. |
| `burstQuietMs`   | Silence that closes the summary of a server return. Default 800.                                                                                           |

Observed output with `fieldLabels: { name: "Name", cpf: "CPF", qty: "Qty" }`, `redactedFields: ["cpf"]` and `redactedScopes: new Set(["customer"])`:

```text
fieldsUpdate("customer", { name: "" }, { name: "Jane Roe" })  -> customer Name vazio → preenchido
fieldsUpdate("order", { name: "" }, { name: "Jane Roe" })     -> order Name vazio → "Jane Roe"
itemUpdate({ item: { id, code: "A1", cpf: "" }, index: 0, patch: { cpf: "111", qty: 2 } })
                                                              -> linha 1 (cód A1) CPF vazio → preenchido
                                                              -> linha 1 (cód A1) Qty vazio → 2
```

Typing in the same field becomes one line after 1200 ms of silence, and past 40 open edits at once (a spreadsheet import) the rest becomes one bulk summary. Values are cut at 40 characters. Fields whose value is an object are skipped by the diff: flatten them, or call `fieldsUpdate` per sub-object scope.

## Crash trail

```tsx
import { ErrorBoundary } from "solid-js";
import { auditedFallback } from "@tropicalhub/kit-audit/solid";

declare function OrderForm(): any;

export const Guarded = () => (
  <ErrorBoundary
    fallback={auditedFallback("OrderForm", (_error, reset) => (
      <button onClick={reset}>Try again</button>
    ))}
  >
    <OrderForm />
  </ErrorBoundary>
);
```

`auditedFallback(component, fallback, options?)` records an `error` line, `erro no componente <component>: <message>`, then runs your fallback and returns what it returns. The message is redacted and cut at 200 characters. Use `auditComponentError(component, error, options?)` when you build the fallback yourself. Options: `locale` (a `BrowserLocale`) and `sanitizeText`. It never throws and never changes what the boundary renders.

## Device health

`device` goes straight to the browser audit, and everything in it is opt-in and off by default. Groups, consent, the privacy notice and the lines written are in `device-health.md`. Update the server destination before turning it on.

## Rules and pitfalls

- `mutations` alone records nothing. Only calls to `activeMutationAuditor()` do.
- The auditor is a module singleton: with two `createAudit` alive, the last one receives the field lines. Keep one audited object at a time.
- A `before` read after the write shows no difference.
- Redaction is by field key, not by value. A free field you did not declare (for example `name`) is written in clear, and the default redactor only covers e-mail, CPF, CNPJ and Brazilian phone numbers.
- Free text bypasses `redactedFields` and meets only `sanitizeText`: the item code in line descriptions, the `reason` of `linesRemoved`, `subject`, `documentSummary`, `record()` text and boundary messages. Keep personal data out of them.
- Never record passwords, tokens, bodies or queries. `userId` is declared and never verified. `sanitizeText: false` writes free text in clear (a LGPD risk).
- Do not read the audit's signals inside your own effects without `untrack`. The library wraps its own reads.
- Symptoms: a session that reopens by itself means `objectId` is unstable; the audit route in the record means `ignoreUrl` is missing; no session under Vitest or `bun test` means Solid resolved to its server build (see Testing).
- After upgrading, Vite can serve the old build: restart with `vite --force` and compare `AUDIT_VERSION` with the installed `package.json`.

## Testing

`@tropicalhub/kit-audit/solid/testing` exports `createTestAudit(options?)`: an `AuditProvider` over an in-memory transport and a fake clock, so `useAudit()` below it works. It needs a DOM (`window`) and the browser build of Solid. Options are `objectId` (default `test-object`), `userId` (`test-user`), `version` (`0.0.0-test`) and the browser options, except `subject`, `sessionId` and `userName`. It turns off `fetch`, XHR and navigation capture. `mutations` is not an option here, so test redaction with `createAudit` and your own transport.

```tsx
import { render } from "solid-js/web";
import { createTestAudit } from "@tropicalhub/kit-audit/solid/testing";

declare function Screen(): any;

export async function savedOnce(host: HTMLElement): Promise<boolean> {
  const test = createTestAudit();
  const dispose = render(
    () => (
      <test.AuditProvider>
        <Screen />
      </test.AuditProvider>
    ),
    host,
  );
  // ...the user clicks Save...
  await test.flush(); // only delivered lines are visible
  const clicks = test.findByKind("click").length;
  dispose();
  return clicks === 1 && test.sessions().length === 1;
}
```

Readers: `records`, `sessions()`, `lines()`, `last(kind?)` (skips the automatic opening line), `findByKind(kind)`, `flush()`, `clear()`, `transport`, `clock` (`clock.advance(ms)` fires the timers) and `audit()` (the running `BrowserAudit`, `undefined` until the session opens). To test the mutation auditor, call `activeMutationAuditor()` after the provider mounted, then `flushAll()` and `await test.flush()`.

- Vitest: set `resolve.conditions: ["browser", "development"]` and `environment: "jsdom"`.
- `bun test`: register a DOM in a preload (`GlobalRegistrator.register()` from `@happy-dom/global-registrator`) and run `bun test --conditions browser`. A `Bun.plugin` redirect is not reliable for bare imports.
