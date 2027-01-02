# @tropicalhub/kit-drafts

## 0.3.0

### Minor Changes

- 9c85836: New hook `useKeptText` (`/react`), for a free text that is sent (comment, message, reply): what is typed before the browser answered what it had kept is no longer lost nor written over the older draft (both are kept, the older one first), and a send asked in that time goes by itself, once, only when there was no older draft. With one, nothing is sent and the person reads the two first. The README has the recipe for a box drawn by the server, typed into before React took the page.

  Fixed: `useKeptDraft(key).isLoaded` did not draw the component again when the browser had no draft for the key, and stayed false.

  Nothing changes for `useFormDraft` and the store.

## 0.2.3

### Patch Changes

- 989343d: The React entry points start with the `"use client"` directive so Next.js App Router components can import the hooks directly from the package subpath.

## 0.2.2

### Patch Changes

- 9d6b95a: Fixed: a draft with a NUL or half of an emoji was refused by Postgres on every try, and the drafts after it in the same browser never reached the account. The refused character is now stored as the replacement character. `runDraftRepositoryConformance` has a new test for it: a repository of your own over `jsonb` may need the same care.
- f889360: The documentation now teaches `bunx @tropicalhub/skills install`, which also works in a project that has not installed `@tropicalhub/skills` yet.

## 0.2.1

### Patch Changes

- c4188aa: Fixed: the first change typed in an untouched form came back to it as a draft from elsewhere: `arrive` was called with what had just been typed and `recoveredAt` said that a text had been recovered. The store tells of a write before the form knows its version; the form now ignores the notice of its own write.

## 0.2.0

### Minor Changes

- 77889a7: Fixed: one draft that the route refuses for what it is (over `maxBytes`, malformed) stopped every other draft after it from ever reaching the account, and was sent again whole on each round of typing. The others now go on, and the refused one is only told again after it changes. New export `DraftRefusedError`: throw it from the `put` of a `DraftAccount` of your own to say the same; any other error still means "not now".

### Patch Changes

- efee8ac: Fixed: when the account failed for a moment (503) after the last key was typed, the draft stayed only on that device until the person typed again or the page was shown again. The retry that already sends the queue every 15 s now also tells the account of the drafts it misses; with none missing it makes no request.
- 5dfa542: Fixed: `outbox.discard`, a second send of the same draft and `leave` had no effect on a queue that was already going: the entry given up was sent all the same, the replaced one went together with the new one, and the rest of a send with several requests went on (and was written back into the browser). They now stop at the request on its way, and its `taken` is no longer reported.
- d9ebb6b: Fixed: a `File`, `Blob` or list of files in a field that the form had not put in `exclude` was kept as `{}` and restored in the place of the file, so the form drew and sent an attachment that did not exist. Those values are now left out of the draft, as documented, and the form keeps its own.
- ced125b: Fixed: `leave()` posted to the other tabs after closing the channel, so with `BroadcastChannel` it always rejected (a sign out that awaits it failed) and the other tabs were not told. And an answer of the account that arrived after leaving wrote the drafts of the person back into the browser.
- f092d02: Fixed: when the browser refused to store an entry of the queue (quota, private window), the next `flush` read the storage, did not find the entry and dropped it without sending, while the person had been told that it was waiting. And an entry that could not be removed or updated after the server took it was sent again on every retry. The page now remembers both by itself.
- ac4c6e8: Fixed: opening a form asks the account for its drafts at once, and when it answered before IndexedDB did, its older copy replaced the newer draft typed without connection, in the page and in the browser. `pull` now waits for the drafts of the browser to be read.
- 5d3c38e: Fixed: `pull` trusted a list that the server answered before a write of this browser arrived. When the connection came back (`push` and `pull` run together) a draft just saved could vanish from the screen, and a draft just sent could come back and be sent again. The list now only takes away drafts the account already had when it was asked, and never brings back one removed while it was on its way.
- e148c2c: Fixed: when the queue went all together and the server answered 429, `httpSend` took it for a refusal of what the person wrote: the send left the queue and the form showed an error. It now waits and goes on the next retry, as with 401, 408 and 5xx.
- 1861fcf: The peer range of React is now `^19.2.0`: `@tropicalhub/kit-drafts/react` imports `useEffectEvent`, which does not exist before 19.2, so an application on 19.0 or 19.1 installed without a warning and failed when the page loaded. Migration: only for who uses the `/react` entry on React 19.0 or 19.1, update React.
- be0a4d6: Fixed: when the person typed again while the browser was still storing the previous version, the end of that write put the previous version back in the store, and the last characters typed were lost from the browser and never reached the account.
- 2f5f158: A browser with a wrong clock no longer loses drafts. With the clock behind, what was typed over a draft from another browser was taken as older and replaced by it; now it always counts as newer than what it was typed over. With the clock ahead, what others wrote was ignored until the real time caught up. `KeptDraft` gains the optional `accountSavedAt`; nothing to migrate.

## 0.1.0

### Minor Changes

- New package: nothing a person types is lost. A form declares its drafts once (`defineDraftForm`: the form, the fields left out, the label of its sends) and the base keeps what is typed in the browser (IndexedDB, with a reserve in `localStorage` and then in memory) and in the account of the person (`createDraftRoutes` for `Bun.serve`, a Postgres repository in `/postgres`, table in `sql/drafts.sql`, a lifetime of 30 days and `purge()`), always only the drafts of whoever asks. The newer draft wins in either direction. A send without connection waits in a queue that survives a reload, is shared by the tabs of the browser (Web Locks, or a lease in `localStorage`) and goes once, with an `Idempotency-Key` that stays the same on every attempt; what the server refuses on return goes back to its draft with the field. When the record changed meanwhile, `reconcile` keeps what only the person changed, takes what only somebody else changed and names the fields both changed, for a choice field by field. `createBrowserDrafts` ties it to the page (`online`, `pagehide`, a retry while something waits); `/react` has `DraftsProvider`, `useFormDraft` (state of the draft: saving, on this device, in the account), `useKeptDraft` and `useOutbox`, with no visual component. Fakes and rules in `/testing`: `createFakeClock`, `createFakeDraftAccount`, `createTestNetwork`, `runDraftRepositoryConformance` and `runDraftStorageConformance`.
