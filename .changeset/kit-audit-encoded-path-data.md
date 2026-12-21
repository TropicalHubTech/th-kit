---
"@tropicalhub/kit-audit": minor
---

Personal data in a path escaped the default redaction when the address carried it percent-encoded, as `encodeURIComponent` writes it: `/people/ana%40example.com` or an escaped phone reached the destination as it was. The path is now read decoded, in the request, resource and navigation lines. The navigation lines also mask opaque segments (`/reset/<token>` is written `/reset/:opaque`), as the request lines already did; `request.maskOpaquePaths: false` keeps both as they came. An e-mail with accents is hidden whole, and the e-mail pattern no longer takes seconds on a very long word without `@`. New: `recordablePath`. Nothing to change in the application.
