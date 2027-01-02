---
"@tropicalhub/kit-drafts": minor
---

New hook `useKeptText` (`/react`), for a free text that is sent (comment, message, reply): what is typed before the browser answered what it had kept is no longer lost nor written over the older draft (both are kept, the older one first), and a send asked in that time goes by itself, once, only when there was no older draft. With one, nothing is sent and the person reads the two first. The README has the recipe for a box drawn by the server, typed into before React took the page.

Fixed: `useKeptDraft(key).isLoaded` did not draw the component again when the browser had no draft for the key, and stayed false.

Nothing changes for `useFormDraft` and the store.
