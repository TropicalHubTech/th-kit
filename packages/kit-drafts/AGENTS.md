# @tropicalhub/kit-drafts

Nothing a person types is lost: drafts in the browser and in the account, the newer one wins, a send without connection waits in a queue that goes once, and a choice field by field when the record changed. Core with no framework and no dependency, browser adapters, `Bun.serve` routes with Postgres, thin React hooks. The look of the sign ("saving", "on this device", "in your account"), of the notice of the queue and of the choice between draft and record, and every text on screen, stay in the application.

## What an app declares

1. **The table:** apply `sql/drafts.sql` (idempotent), or give `createPostgresDraftRepository(sql, { table })` a table of your own with the same columns (`owner_id`, `key`, `form_values`, `base_values`, `saved_at`, `expires_at`).
2. **The routes:** `createDraftRoutes(repository, { authenticate, path })` into `Bun.serve`. `authenticate` answers `{ id }` of the person from the session, or null.
3. **A periodic job** that calls `repository.purge()`.
4. **Each form:** `defineDraftForm<Values>({ form, exclude, label, isEdit?, fieldLabels?, describe? })` in a file the screen shares.
5. **The runtime, once per person signed in:** `createBrowserDrafts({ personId, routes, fetch })` after the sign in and `await runtime.leave()` on sign out, inside `<DraftsProvider runtime={runtime}>`.
6. **The send of each form** throws `SendUnreachedError(requests)` when the server could not be reached, and the form calls `draft.submit(values, send)`.
7. **A free text that is sent** (comment, message, reply): `useKeptText(key, empty, send)` instead of `useFormDraft`. It keeps both what the browser had and what is typed before the browser answered, and sends once what was asked meanwhile. `empty` is `{ text: "", ...lists }`; the README has the recipe for a box the server draws.
8. **The screen:** `draft.state`, `draft.recoveredAt`, `draft.conflicts` and `draft.isWaiting` are what it draws; `useOutbox()` is the notice of what waits.

## Rules the base keeps

- **Key:** `form:subject` or `form:subject:part`. The form is lowercase letters, digits and dashes (up to 40), the subject is `new` or an id of letters, digits, dots, dashes and underscores (up to 80), the part is lowercase letters, digits and dashes. `draftKeyOf` and `defineDraftForm` throw at the declaration, with the fix, when a place could not be kept.
- **The newer wins**, by `savedAt`: in the browser against the account, in the account against a late write (`put` answers what stays), and between two browsers. A write with a clock ahead of the server counts as now. A write that is kept starts the lifetime again (30 days; `lifetimeDays` on the client and on the repository, the same number on both).
- **Only the person's own:** every repository call carries `ownerId`. The key of somebody else is a key that does not exist (404, the same as a key that was never written). The routes never publish a draft anywhere and never log one: pass `onError` for failures, it gets the error and never the text of a draft.
- **Left out:** `exclude` fields are never kept and never come back from an older draft that still had them. A file is never kept; put its name in a field of its own if the form wants it back.
- **The queue:** one entry per draft (sending again replaces it), sent in order, one at a time, with the entry written to the browser before it goes. An entry is `taken` (gone, with its draft unless `keepsDraft`), `refused` (leaves the queue, goes back to its draft with the code and the fields, which the form gets once in `handlers.refused`) or `unreached` (stays and stops the line). 401, 408, 429 and 5xx are unreached. A send cut in the middle goes on from the request that did not arrive, also after a reload.
- **Once:** each request has an `idempotencyKey`, the id of the entry and its place, the same on every attempt, sent as the `Idempotency-Key` header. A lost answer is the same send: the server answers the record that exists. Without a key of the app the creation is a duplicate, so make the id of the record in the browser.
- **Tabs:** `createBrowserDrafts` takes a lock by person (Web Locks; without them a lease in `localStorage` that a closed tab loses after 10 s; without either only one tab is assumed) so the tabs do not send the same queue, and tells the other tabs by `BroadcastChannel` (or `storage` events) to read the queue again.
- **The page:** the `online` event sends the queue and tells the account; `pagehide` and the page being hidden write what waits for the pause; a retry every 15 s while a send waits or the account misses a draft, and the browser says it is online; a form opened brings what another browser wrote, at most every 5 s.
- **Typed before the browser answered** (`useKeptText`): never written over the older draft; it goes after it. A send asked then goes by itself only when there was no older draft. In a form of `useFormDraft` and in a direct `store.keep`, what is in the page takes the older one's place.
- **Record changed meanwhile** (`isEdit`): the draft keeps the record as it was (`base`); `reconcile(base, draft, current)` keeps what only the person changed, takes what only somebody else changed and names the fields both changed in `conflicts`, which keep the draft until the person chooses. With nothing changed against the record, there is no notice.

## Pitfalls

- A form that keeps a secret by leaving it out of `exclude` stores it in the browser and in the account. Name every secret field.
- A draft of restricted data (a salary, a contract value) is fine for its own writer, who may type it already. Never put drafts on a realtime channel or in a log.
- Never write a free text with `store.keep` before `store.isLoaded()`: it replaces the older draft being read. `useKeptText` does this for you.
- The `send` of `useKeptText` queues under a key of its own (a `part` for each message) with `keepsDraft: false`. Under the key of the box, a second send replaces the first.
- Do not build a second `createBrowserDrafts` for the same person on one page: two runtimes send the same queue twice only when the lock is missing; give both the same `exclusively`.
- `reconnected()` is for a signal the page does not see itself (a socket that came back). The `online` event is already wired.
- The `fetch` you give carries the cookie and the headers your API asks for. A call that answers 4xx other than 401, 404 and 408 is a refusal of the draft route: the draft stays in the browser, and on 400, 413, 415 and 422 the others go on and this one is only told again after it changes. An account of your own says the same by throwing `DraftRefusedError` from `put`.
- The memory storages and repository are for tests. `runDraftStorageConformance` and `runDraftRepositoryConformance` run against a storage or repository of your own.
- Do not test layout or text of the sign: test the rule (which draft wins, what is left out, what goes once).

## Testing

`/testing`: `createFakeClock()` (`advance(ms)` runs the pause of the typing and the retry), `createFakeDraftAccount()` (`isOnline = false` fails every call), `createTestNetwork(handler)` (`isOnline`, `loseAnswers`, `received` with the idempotency keys) between a client and `createDraftRoutes(...).fetch`, and the memory storages and repository.

## Exports reference

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-drafts`

- `interface Clock`: The clock and the timers the store and the queue use, so a test moves them by hand (`createFakeClock`, in `/testing`).
- `function createDraftStore(options: DraftStoreOptions)`: The drafts of one person in one browser.
- `function createOutbox(options: OutboxOptions)`: What waits for the connection, in the order it was sent.
- `const DEFAULT_DRAFT_PATH`: Where the routes live unless the app says otherwise.
- `function defineDraftForm<Values extends object>(`: Declares the drafts of a form in one place, to use on every screen that draws it.
- `interface Draft`
- `const DRAFT_KEY_PATTERN`: `form:subject`, or `form:subject:part`.
- `const DRAFT_LIFETIME_DAYS`: A draft not written for this long is gone, in the account and in the browser.
- `interface DraftAccount`: The account's side: the drafts route of the person.
- `interface DraftAddresses`: The addresses of the routes of the account, for the browser.
- `const draftAddressesAt`: The addresses the routes of `createDraftRoutes` answer at, for a given path.
- `interface DraftConflict`: A field that the person and somebody else both changed, each to something else.
- `interface DraftDeclaration<Values extends object>`: What a form declares to keep what is typed in it.
- `interface DraftErrorBody`: What a refusal looks like on the wire.
- `const DraftErrorCode`: The codes a refusal of a draft carries, field by field.
- `type DraftForm<Values extends object>`: A form declared once: give it the place it is drawn in and it says its declaration.
- `interface DraftFormPlace`: The place of a form on screen: the record it edits or is created in, and which of several in it.
- `function draftKeyOf(`: The same place always gives the same key, and two places never share one.
- `interface DraftPlace`: What a form says about itself to have a draft: the rest is the base's.
- `interface DraftRefusal`: What the server said when a send that waited for the connection got there.
- `class DraftRefusedError extends Error`: What `put` of a `DraftAccount` throws when the account will never take this draft as it is (too big, not a draft): it stays in the browser, the others go on, and it is only told again after it changes.
- `type DraftState`: Where a draft is right now, as the sign beside the form says it.
- `type DraftStep`: Where something went wrong without stopping the person: the draft still lives in the page.
- `interface DraftStorage`: The browser's side: IndexedDB in the app, a map in tests.
- `type DraftStore`
- `interface DraftStoreOptions`
- `type FieldValues`
- `const isDraftKey`
- `const isEmptyDraft`: The draft says nothing the record does not: keeping it would only show a notice about nothing.
- `const isExpired`: Not written for `DRAFT_LIFETIME_DAYS`: it is gone, here as in the account.
- `const isSameValue`
- `interface KeptDraft extends Draft`: A draft as this browser keeps it.
- `function keptValues(values: object, exclude: readonly string[]`: What goes into the draft: every field but the ones left out (secrets, files), as plain JSON.
- `const MAX_DRAFT_BYTES`: What one draft may weigh as JSON: a long text with its formatting fits.
- `function memoryDraftStorage(): DraftStorage &`: The browser of a test, and the last reserve where nothing else keeps: a map, with nothing shared between two.
- `function memoryOutboxStorage(): OutboxStorage &`
- `function newerDraft<Kept extends`: The one written last.
- `type Outbox`
- `interface OutboxEntry`: A send that did not reach the server, waiting for the connection.
- `interface OutboxOptions`
- `interface OutboxRequest`: One call to the API as the form made it, with the id that was born in the browser: sent again, it is the same send.
- `interface OutboxStorage`
- `function parseDraft(body: unknown): ParseResult<Draft>`: Checks a draft that came back from the account.
- `function parsePutDraft(body: unknown): ParseResult<PutDraftInput>`: Checks the body of a write: `values` an object, `base` an object or null, `savedAt` an instant with its offset.
- `type ParseResult<Value>`
- `type PutDraftInput`: The body of a write to the account: the key goes in the path.
- `function reconcile(base: FieldValues, draft: FieldValues, current: FieldValues): Reconciled`: A draft of a change, put over the record as it is now.
- `interface Reconciled`
- `function restoredValues<Values extends object>(`: The form as the draft left it: the fields of the draft over the ones it starts with.
- `type SendResult`
- `class SendUnreachedError extends Error`: Throw it from the send of a form when the server could not be reached: `useFormDraft` takes the requests that did not go, queues them and the form stays as it is.
- `const systemClock: Clock`

### `@tropicalhub/kit-drafts/protocol`

- `const DEFAULT_DRAFT_PATH`: Where the routes live unless the app says otherwise.
- `interface Draft`
- `const DRAFT_KEY_PATTERN`: `form:subject`, or `form:subject:part`.
- `const DRAFT_LIFETIME_DAYS`: A draft not written for this long is gone, in the account and in the browser.
- `interface DraftAddresses`: The addresses of the routes of the account, for the browser.
- `const draftAddressesAt`: The addresses the routes of `createDraftRoutes` answer at, for a given path.
- `interface DraftErrorBody`: What a refusal looks like on the wire.
- `const DraftErrorCode`: The codes a refusal of a draft carries, field by field.
- `type FieldValues`
- `const isDraftKey`
- `const MAX_DRAFT_BYTES`: What one draft may weigh as JSON: a long text with its formatting fits.
- `function parseDraft(body: unknown): ParseResult<Draft>`: Checks a draft that came back from the account.
- `function parsePutDraft(body: unknown): ParseResult<PutDraftInput>`: Checks the body of a write: `values` an object, `base` an object or null, `savedAt` an instant with its offset.
- `type ParseResult<Value>`
- `type PutDraftInput`: The body of a write to the account: the key goes in the path.

### `@tropicalhub/kit-drafts/browser`

- `interface BrowserDraftsOptions`
- `interface BrowserEnvironment`: What the runtime listens to.
- `interface BrowserPlace`: The IndexedDB database of the app, and whose drafts these are: two people of one browser never read each other's.
- `function createBrowserDrafts(options: BrowserDraftsOptions): DraftsRuntime`: The drafts of one person in this page.
- `function createTabChannel(name: string, options: TabChannelOptions`: A channel of the browser by name: `BroadcastChannel`, or `storage` events where there is none, or nothing where there is neither.
- `function createTabLock(name: string, options: TabLockOptions`: One lock across the tabs of a browser.
- `interface DraftsRuntime`: The drafts of the person signed in, in this browser: the store, the queue and the events of the page tied together.
- `type Exclusively`: Runs `run` while no other tab runs one with the same name.
- `type Fetch`
- `function httpDraftAccount(routes: DraftAddresses, fetcher: Fetch`: The account over HTTP, with the fetch of the app (its cookie, its origin).
- `function httpSend(`: Sends a request of the queue again, as it was, with its `Idempotency-Key`.
- `const indexedDbDraftStorage`
- `const indexedDbOutboxStorage`
- `type OutboxOutcome`
- `function readDraftRefusal(body: unknown): Refusal`: Reads `{ error: { code, fields } }`, the body the routes of this kit refuse with.
- `interface Refusal`: What a refusal of the server says: a code and the fields it names.
- `interface TabChannel`: Tells the other tabs that something changed, and hears when they do.
- `interface TabChannelOptions`
- `interface TabLockOptions`

### `@tropicalhub/kit-drafts/react`

- `interface DraftHandlers<Values>`
- `const DraftsProvider`: The drafts of the person, for every form below it.
- `type FormDraft<Values extends object`
- `const useDrafts`
- `function useFormDraft<Values extends object>(`: Ties a form to the drafts of the person: what it starts with, what it keeps while it is typed, and what happens to a send that waits for the connection.
- `function useKeptDraft(key: string)`: One draft by key, for a text that keeps its own (a description, the comments of a record): what is kept, where, and whether a send of it waits for the connection.
- `function useKeptText<Values extends`: A free text that keeps its own draft and is sent (a comment, a message, a reply), with what goes with it (the files, by what names them).
- `function useOutbox()`: The queue, live, for the notice that says what waits for the connection.
- `function useOutboxOutcomes(listener: (outcome: OutboxOutcome)`: Hears what came of each send that waited (taken, or refused with its fields), for a toast.
- `function useShowsWaiting(draftKey: string | null | undefined, isShown: boolean): void`: While this form is on screen saying that its send waits, the notice of the queue leaves that one out.

### `@tropicalhub/kit-drafts/server`

- `function createDraftRoutes(`
- `function createMemoryDraftRepository(`: The repository of a test, with the rules of the real ones.
- `interface DraftOwner`: Who is asking, from the session.
- `interface DraftRepository`: The drafts of the accounts, on the server.
- `interface DraftRepositoryOptions`
- `interface DraftRoutes`
- `interface DraftRoutesOptions`
- `interface MemoryDraftRepository extends DraftRepository`

### `@tropicalhub/kit-drafts/postgres`

- `function createPostgresDraftRepository(`
- `interface PostgresDraftRepositoryOptions extends DraftRepositoryOptions`

### `@tropicalhub/kit-drafts/testing`

- `function createFakeClock(start`
- `function createFakeDraftAccount(): DraftAccount &`: The account of a test, with the rule of the server: the newer draft stays.
- `function createMemoryDraftRepository(`: The repository of a test, with the rules of the real ones.
- `function createTestNetwork(`
- `interface FakeClock extends Clock`: A clock that only moves when the test says: `advance` runs the timers that fall due, in order.
- `function memoryDraftStorage(): DraftStorage &`: The browser of a test, and the last reserve where nothing else keeps: a map, with nothing shared between two.
- `function memoryOutboxStorage(): OutboxStorage &`
- `function runDraftRepositoryConformance(`: The rules every repository of the account must keep.
- `function runDraftStorageConformance(`: The rules every browser storage must keep: what is written is read back, by key, and clearing leaves nothing.
- `interface TestNetwork`: A network between a client and the routes of `createDraftRoutes` (or any handler of a Request) that fails when the test says.

<!-- exports:end -->
