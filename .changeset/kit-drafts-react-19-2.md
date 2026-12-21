---
"@tropicalhub/kit-drafts": patch
---

The peer range of React is now `^19.2.0`: `@tropicalhub/kit-drafts/react` imports `useEffectEvent`, which does not exist before 19.2, so an application on 19.0 or 19.1 installed without a warning and failed when the page loaded. Migration: only for who uses the `/react` entry on React 19.0 or 19.1, update React.
