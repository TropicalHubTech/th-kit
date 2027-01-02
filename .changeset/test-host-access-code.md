---
"@tropicalhub/kit-auth": minor
---

Access code for a test host on the internet: `@tropicalhub/kit-auth/access-code` asks one shared code before any screen, API, sign-in or WebSocket. Everything is closed but the paths declared open; a navigation goes to your code page with a `next` of the same origin, anything else gets `401` `access_code_required`. `createAccessCode` gives the route that takes the code, `protect` and `protectFetch` for `Bun.serve`, `requirePass` for a handler of your own, and `isUnlocked`, which is the `accessGate` of the quick sign-in. The pass is a signed cookie derived from the code, so a new code ends every pass and nothing is stored, and wrong codes are limited per network, per IPv6 `/48` and for the whole process. `/access-code/client` and `/access-code/react` give the screen the sending, the wait and the way on, with no visuals, and `createFakeAccessCodeClient` is in `/testing`. It is a door for a test place, not a login: never use it in production.
