<div align="center">

# ✍️ @tropicalhub/kit-drafts

**Nothing a person types is lost. Every form keeps its draft in the browser and in the account, a send without connection waits and goes once, and a record that changed meanwhile is a choice field by field.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-drafts?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-drafts)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-drafts?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-drafts)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-drafts)

</div>

---

## ✨ Why

- 💾 **Kept twice.** In the browser (IndexedDB, then `localStorage`, then memory) after a short pause in the typing and when the page is hidden, and in the account every few seconds, so the draft follows the person to another device.
- 🕑 **The newer one wins.** Browser against account, in either direction, and an older copy that arrives late never undoes a newer one. A browser whose clock is wrong still sees what the others write, and what is typed over a draft always counts as newer than it.
- 📡 **A send without connection waits.** The form never empties or closes. The queue survives a reload, is shared by the tabs, and sends once: the same `Idempotency-Key` on every attempt.
- 🔀 **A record that changed meanwhile.** What only the person changed is kept, what only somebody else changed is taken, and what both changed is named, for a choice field by field.
- 🔒 **Only the person's own.** Every call carries the id of whoever asks: the key of somebody else does not exist. Drafts expire after 30 days.
- 🧱 **A form is a declaration.** The second form is one more `defineDraftForm`; the base does not change.
- 📦 **No dependency.** The client weighs <!-- bench:size.sizes.kit-drafts/browser.gzipBytes /1000 -->5.6 KB in the browser, with the queue and the stores.

## 📦 Install

```bash
bun add @tropicalhub/kit-drafts
```

## 🚀 Quick start

Apply `sql/drafts.sql` and mount the routes, next to your own:

```ts
import { createDraftRoutes } from "@tropicalhub/kit-drafts/server";
import { createPostgresDraftRepository } from "@tropicalhub/kit-drafts/postgres";

const drafts = createPostgresDraftRepository(sql);
const { routes } = createDraftRoutes(drafts, {
  path: "/api/drafts",
  authenticate: (request) => sessionOf(request), // { id } or null
});
Bun.serve({ routes: { ...routes } });

// In a periodic job: what expired goes away.
await drafts.purge();
```

Declare the form once, in a file the screen shares:

```ts
import { defineDraftForm } from "@tropicalhub/kit-drafts";

export const noteForm = defineDraftForm<{ title: string; body: string; pin: string }>({
  form: "note", // lowercase letters, digits and dashes
  exclude: ["pin"], // never kept: secrets, codes, files
  label: ({ title }) => `Note ${title}`, // how the queue names a send that waits
});
```

Start the drafts of the person after the sign in, and give them to the tree:

```tsx
import { createBrowserDrafts } from "@tropicalhub/kit-drafts/browser";
import { DraftsProvider, useFormDraft } from "@tropicalhub/kit-drafts/react";

const runtime = createBrowserDrafts({
  personId: person.id,
  routes: "/api/drafts",
  fetch: appFetch,
});
// On sign out: await runtime.leave();

function NoteForm({ noteId }: { noteId: string | null }) {
  const draft = useFormDraft(noteForm({ subjectId: noteId }), initialValues, {
    arrive: setValues, // a draft that came after the form was drawn
    isUntouched: () => !isTyped.current,
    refused: showFieldErrors, // the send that waited came back refused
    taken: closeForm,
  });
  useEffect(() => draft.keep(values), [values]); // on every change
  // draft.state: "saving" | "device" | "account" | null, for the sign beside the form
  // draft.recoveredAt, draft.conflicts, draft.choose(field, "own" | "current"), draft.isWaiting

  async function send() {
    const answer = await draft.submit(values, () => api.createNote(values)); // "taken" | "waiting"
  }
}
```

`api.createNote` throws `SendUnreachedError(requests)` when the server could not be reached: the requests are queued, the form stays as it is and says it will send by itself.

## 🧩 Declare the second form

A new form is a declaration. Nothing in the base changes:

```ts
export const commentForm = defineDraftForm<{ text: string }>({
  form: "comment",
  label: ({ text }) => `Comment ${text.slice(0, 20)}`,
});

// One draft for each note that is commented on, and one for each answer:
useFormDraft(commentForm({ subjectId: noteId }), { text: "" }, handlers);
useFormDraft(
  commentForm({ subjectId: noteId, part: `answer-${commentId}` }),
  { text: "" },
  handlers,
);
```

Set `isEdit: true` for a form that changes a record: its draft keeps the record as it was when the typing started, and what somebody else changed meanwhile is chosen field by field. A form is only declared once per way of using it: `invoice` and `invoice-renewal` are two keys.

## 💬 A free text that is sent

A comment, a message, a reply: a box that keeps its own draft and empties when it is sent. Use `useKeptText` for it, and `useFormDraft` for a form, where what is in the page may take the place of an older draft.

Between the page being drawn and the browser answering what it had kept (hundreds of milliseconds on a phone) a person may already be typing. `useKeptText` holds that apart, so the older draft is not written over: once the browser answers, the new words go after the older ones (`text` on a new paragraph, every list with both) and both are kept. A send asked in that time goes by itself, once, when there was no older draft. With one, nothing is sent: the person reads the two first.

```tsx
import { draftKeyOf } from "@tropicalhub/kit-drafts";
import { useKeptText } from "@tropicalhub/kit-drafts/react";

const empty = { text: "", files: [] as { id: string; name: string }[] };

function CommentBox({ noteId }: { noteId: string }) {
  const key = draftKeyOf({ form: "comment", subjectId: noteId });
  const comment = useKeptText(key, empty, async ({ text, files }, runtime) => {
    const id = crypto.randomUUID();
    await runtime.queue({
      // A key of its own: a second send under the same key would take the place of the first.
      draftKey: draftKeyOf({ form: "comment", subjectId: noteId, part: id }),
      label: "A comment",
      keepsDraft: false,
      requests: [
        { method: "POST", path: `/api/notes/${noteId}/comments`, body: { id, text, files } },
      ],
    });
    void runtime.outbox.flush();
  });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void comment.send(); // true: it went
      }}
    >
      <textarea
        value={comment.values.text}
        onChange={(event) => comment.change({ text: event.target.value })}
      />
      <button type="submit">Send</button>
    </form>
  );
}
```

- `change` takes the fields that change, or a function of what is there now, for a file that finished uploading: `comment.change(({ files }) => ({ files: [...files, file] }))`. A `File` is never kept: keep what names it.
- The box is empty as soon as `send` runs. If `send` throws, what it had comes back, before what was typed meanwhile, and the promise of `comment.send()` rejects. Handing it to the queue, as above, keeps it on the device before it goes; a `send` that only calls your API loses it if the page closes on the way.
- A send with an empty `text` and empty lists sends nothing. Changing the box after asking an early send cancels it.
- A send of the queue that the server refuses leaves the queue. Put its text back in the box from `useOutboxOutcomes` (the request is in `entry.requests`).
- It needs the runtime of a signed in person: while `DraftsProvider` has none, what is typed is held in the page and nothing is sent.

### Typed before React took the page

A box drawn by the server takes words, and a press of Enter or of the button, before React is there. Read the field on the first layout effect, and hold the browser's own submit with a script in the server's HTML:

```tsx
const HOLD = `{const form = document.currentScript.closest("form");
form.addEventListener("submit", (event) => { event.preventDefault(); form.isSendAsked = true; });}`;

// In CommentBox:
const box = useRef<HTMLTextAreaElement>(null);
useLayoutEffect(() => {
  const field = box.current;
  if (!field?.value || comment.values.text) return;
  comment.change({ text: field.value });
  const form = field.form as (HTMLFormElement & { isSendAsked?: boolean }) | null;
  if (form?.isSendAsked) void comment.send();
}, []);

// In the form: ref={box} on the textarea, and after the button:
<script dangerouslySetInnerHTML={{ __html: HOLD }} />;
```

The flag is a property and not an attribute, so the HTML still matches on hydration. With a content security policy, give the script your nonce. React warns in development when it draws the script in the browser (a navigation inside the app), where it is not needed.

## 🔁 Sending twice is safe

The queue gives every request an `idempotencyKey` (the id of the entry and the place of the request) that stays the same on every attempt, and `httpSend` sends it as the `Idempotency-Key` header. Make the id of the record in the browser and answer a second creation with the record that exists, or keep the key for a day and answer the same. The kit never sends a request again after the server took it, and after a lost answer the second attempt is the same send.

## 📚 API

| Entry                              | What it has                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `@tropicalhub/kit-drafts`          | `defineDraftForm`, `createDraftStore`, `createOutbox`, `draftKeyOf`, `reconcile`, `newerDraft`, memory storages. No DOM, no framework |
| `@tropicalhub/kit-drafts/protocol` | the draft and its key, `parsePutDraft`, `DraftErrorCode`, limits, `draftAddressesAt`. Safe for the browser and the server             |
| `@tropicalhub/kit-drafts/browser`  | `createBrowserDrafts`, `indexedDbDraftStorage`, `httpDraftAccount`, `httpSend`, `createTabLock`, `createTabChannel`                   |
| `@tropicalhub/kit-drafts/react`    | `DraftsProvider`, `useFormDraft`, `useKeptText`, `useKeptDraft`, `useShowsWaiting`, `useOutbox`, `useOutboxOutcomes`                  |
| `@tropicalhub/kit-drafts/server`   | `createDraftRoutes`, `createMemoryDraftRepository`, the `DraftRepository` interface                                                   |
| `@tropicalhub/kit-drafts/postgres` | `createPostgresDraftRepository(sql, { table?, lifetimeDays? })`; table in `sql/drafts.sql`                                            |
| `@tropicalhub/kit-drafts/testing`  | `createFakeClock`, `createFakeDraftAccount`, `createTestNetwork`, `runDraftRepositoryConformance`, `runDraftStorageConformance`       |

The rules, the refusal codes and the pitfalls are in [AGENTS.md](./AGENTS.md).

## 🏎️ Performance

Gzip size of what a page loads (budgets and numbers in `docs/performance.md`):

| Entry                     | Gzip                                                               |
| ------------------------- | ------------------------------------------------------------------ |
| `/browser` (with core)    | <!-- bench:size.sizes.kit-drafts/browser.gzipBytes /1000 -->5.6 KB |
| `/react` (react external) | <!-- bench:size.sizes.kit-drafts/react.gzipBytes /1000 -->3.2 KB   |
| `/server`                 | <!-- bench:size.sizes.kit-drafts/server.gzipBytes /1000 -->2.1 KB  |

## 🤖 For AI agents

`AGENTS.md`, `llms.txt` and `llms-full.txt` ship in the package, with a skill under `skills/`: `bunx @tropicalhub/skills install`.

## 📄 License

MIT
