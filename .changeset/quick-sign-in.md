---
"@tropicalhub/kit-auth": minor
---

Quick sign-in, to test with several accounts: `@tropicalhub/kit-auth/quick-sign-in` signs in as anybody with one click, only where it is allowed. `createQuickSignInRoutes` is on for a developer on their own machine (requests that came through a tunnel or a proxy get 404), or on a test host that asked for it by its own name, over https and behind an access gate that is asked at every request. Anywhere else the routes do not exist, and a request for it that does not fit, such as a variable copied into production, refuses to start. The session is the one of the normal sign-in, an inactive account gets none, and every entry goes to your `record` marked `quick`. `/quick-sign-in/client` and `/quick-sign-in/react` give the screen the list, the search, the refusals and the click, with no visuals.

A new document whenever the person changes: `openFreshOnPersonChange`, `openFreshDocument` and `isLeavingDocument` in `/client`. Navigating inside the same document after another person signed in could leave them on a screen that never finished loading. The snapshot of the client gains `changedBy`, the action whose answer made its state, and `createAuthRoutes` answers its `basePath`.
