---
"@tropicalhub/kit-auth": minor
---

`@tropicalhub/kit-auth/oauth`:

- **Changes behaviour.** An error in an authorization request (bad `scope`, `resource`, `response_type` or PKCE, an inactive account) is no longer redirected by itself to an address nobody vouched for, which made the server an open redirector for anybody who registered one (RFC 9700 section 4.11.2). The person gets a `400` page with a link and goes only if they click it; `renderRedirectError` replaces the page. Redirected as before: localhost, and apps whose metadata document is named by `allowClientIds` or `allowHosts`. A correct app with an `https` address still receives the same error, after that click.
- `onError` is told whose fault it is: `onError(error, { fault })`, `"client"` for what a request named or sent (a wrong or unreachable metadata document, a body that broke off) and `"server"` for a store, hook, limiter or the kit. A hook with one argument works as before. A token or registration body that breaks off now answers `400` instead of `503`.
- `clientRegistration.dynamic.appSchemes` lets registered native apps use their own scheme (`cursor://...`, RFC 8252). Off by default, matched exactly, never from a metadata document. `ConsentDetails` gains `redirectAppScheme`, and for such an address `redirectHost` is `scheme://`.
