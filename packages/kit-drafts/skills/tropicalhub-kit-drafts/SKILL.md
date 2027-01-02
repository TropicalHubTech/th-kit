---
name: tropicalhub-kit-drafts
description: Guides correct use of @tropicalhub/kit-drafts, drafts that never lose what a person types (defineDraftForm, createBrowserDrafts and indexedDbDraftStorage from /browser, DraftsProvider, useFormDraft, useKeptText and useOutbox from /react, createDraftRoutes from /server, createPostgresDraftRepository from /postgres, SendUnreachedError). Use when the user asks that a form keeps what is typed, a draft that survives a reload, a closed tab or a lost connection, saving a form to the account, offline or "send when the connection is back", a queue of pending sends, idempotent resend, a message or comment box that keeps what is typed, text lost because it was typed before the page finished loading, a choice between a draft and a record that somebody else changed, or when code imports @tropicalhub/kit-drafts. Also use to replace a hand-written localStorage draft.
---

# @tropicalhub/kit-drafts

Every form keeps its draft in the browser (IndexedDB) and in the account (the server), the newer one wins, a send without connection waits in a queue that goes once, and a record that changed meanwhile becomes a choice field by field. Tables, session, screen text and the look of the signs stay in the application.

## Steps

1. Apply `sql/drafts.sql`. `createDraftRoutes(createPostgresDraftRepository(sql), { authenticate, path })` into `Bun.serve`; a periodic job calls `repository.purge()`.
2. One `defineDraftForm<Values>({ form, exclude, label })` per form, in a file the screen shares. `exclude` every secret, code and file.
3. After the sign in, `createBrowserDrafts({ personId, routes, fetch })` once, in `<DraftsProvider runtime>`; `await runtime.leave()` on sign out.
4. In the form, `useFormDraft(declaration, initialValues, handlers)`: call `draft.keep(values)` on every change, start from `draft.starting`, send with `draft.submit(values, send)`.
5. The API call of the form throws `SendUnreachedError(requests)` when the server could not be reached; the record has its id born in the browser, so a second send is the same send.
6. For a free text that is sent (comment, message, reply) use `useKeptText(key, { text: "", files: [] }, send)` instead: `values`, `change`, `send()`; `send` queues under a key of its own with `keepsDraft: false`. For a box the server draws, follow the recipe in the README.
7. Draw `draft.state` (`saving`, `device`, `account`), `draft.recoveredAt`, `draft.conflicts` (with `draft.choose`) and the queue (`useOutbox`).

## Right patterns

- A second form is one more `defineDraftForm`; `part` tells several in the same place apart (`answer-<id>`).
- `isEdit: true` for a form that changes a record: its draft keeps the record as it was and offers the choice field by field.
- The `fetch` of the app is the one given to `createBrowserDrafts`: its cookie and headers apply to the drafts and to the queued sends.
- Turn the refusal that comes back from the queue into field errors in `handlers.refused`, the same function the form uses for a refusal of its own.
- Tests: `createFakeClock`, `createTestNetwork` between the client and `createDraftRoutes(...).fetch`, memory storages.

## Pitfalls

- `store.keep` before `store.isLoaded()` replaces the older draft being read: for a free text use `useKeptText`, which holds what is typed until then.
- A secret not named in `exclude` is stored in the browser and in the account.
- A creation without an id born in the browser (or the `Idempotency-Key` header read by the server) is made twice when the answer is lost.
- Two `createBrowserDrafts` for one person on one page need the same `exclusively` lock.
- Never put a draft on a realtime channel or in a log: it may hold what only its owner may read.
- The memory storages are for tests.
- Which fields a form may keep, and which texts the signs say, are decisions of the product: ask, do not invent them.

Full reference: `node_modules/@tropicalhub/kit-drafts/llms-full.txt`.
