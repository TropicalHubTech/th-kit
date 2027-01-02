# Preview access

`@tropicalhub/kit-acceptance/access` keeps one code per preview scope (usually a pull request), stable across commits of that scope and different for every other scope.

- `deriveAcceptanceAccessCode(secret, scope)` returns `XXXX-XXXX` (8 characters from an unambiguous alphabet, 32 values per character) from an HMAC of the scope. The secret has at least 32 characters; the same scope and secret always give the same code.
- `normalizeAcceptanceAccessCode(input)` strips spaces and hyphens and uppercases; `formatAcceptanceAccessCode(input)` adds the hyphen back.
- `hashAcceptanceAccessCode(code)` and `acceptanceAccessHashForScope(secret, scope)` give the SHA-256 hex the preview configuration can store instead of the plain code.
- `verifyAcceptanceAccessCode(code, expectedHash)` compares in constant time and refuses wrong length, ambiguous characters and another scope's code.
- `createAcceptanceAccessSession({ scope, expectedHash, nowSeconds, ttlSeconds? })` returns the signed cookie value (12 hours by default, `ACCEPTANCE_ACCESS_SESSION_TTL_SECONDS`). `verifyAcceptanceAccessSession(token, { scope, expectedHash, nowSeconds })` checks signature, scope and expiry.
- `ACCEPTANCE_ACCESS_COOKIE` is the suggested cookie name; the application may choose another.

The workflow derives the code from a repository-side secret and the pull request scope, posts the code in the pull request for the team to send, and the preview checks the code derived from the same secret and the host scope. Gate pages, the decision API and any route that writes the decision; set an `httpOnly`, `secure`, `sameSite=lax` cookie after the right code; fail closed in a deployed preview when the secret or hash is missing; never put the code in a URL or log it. Local development and tests may switch the gate off.

## A pass for a signed-in reviewer

An application that already knows the reviewer opens the preview with a pass instead of the code.

- `deriveAcceptancePassKey(secret, scope)` gives the key of one scope. The application holds the secret; the preview is configured with the key of its own scope only (`ACCEPTANCE_PASS_KEY` or another name), beside the code hash.
- `createAcceptancePass({ key, scope, slug, destination, nowSeconds, ttlSeconds? })` signs a pass for one package and one full address (`https://`, or `http://` on this machine), 60 seconds by default and at most 5 minutes (`ACCEPTANCE_PASS_TTL_SECONDS`, `ACCEPTANCE_PASS_MAX_TTL_SECONDS`).
- `verifyAcceptancePass(token, { key, scope, origin, nowSeconds })` returns `{ slug, destination, id, expiresAt }` or `null`. `scope` and `origin` come from the preview's own configuration, never from the request.

Issue the pass on the click, after checking the person may review the delivery, with a destination from the package links. Post it in the body of a form to a route of the preview, which verifies it, creates the usual session with `createAcceptanceAccessSession`, sets the cookie and redirects with `303` to `destination`; without a valid pass it shows the code screen. The pass can be replayed until it expires: remember `id` to accept it once. Open the preview as its own page, not in an `<iframe>` of another site.
