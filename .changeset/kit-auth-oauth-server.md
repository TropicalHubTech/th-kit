---
"@tropicalhub/kit-auth": minor
"@tropicalhub/kit-mcp": minor
---

kit-auth: `@tropicalhub/kit-auth/oauth`, an OAuth 2.1 authorization server for the assistants that connect to an application (an MCP server above all). `defineOAuthServer` serves the discovery documents (RFC 8414 and RFC 9728), client registration by Client ID Metadata Document (with protection against requests to the internal network) or by dynamic registration, `/oauth/authorize` with a signed consent request that the application renders and answers with `decide`, and the token, registration and revocation endpoints. PKCE S256 only, single-use codes, refresh tokens that rotate (a spent one presented again ends the whole grant), tokens stored as hashes and bound to one resource (RFC 8707), strict redirect addresses, RFC 6749 JSON errors and per-network limits. `verifyAccessToken`, `listGrants`, `revokeGrant` and `revokeAllOf` let the application check tokens and show and end grants; `subjectStillActive` is asked at every verification so a person who leaves loses their tokens at once. Memory and Postgres stores (`/oauth/postgres`, tables in `sql/auth.sql`) and a conformance suite (`/oauth/testing`).

kit-mcp: the 401 can point to the protected resource metadata (`resourceMetadataUrl` and `challengeScope` options, `WWW-Authenticate: Bearer resource_metadata="..."`, `error="invalid_token"` when a token was sent), and `resourceMetadataUrl` and `protectedResourceMetadata` build the address and the RFC 9728 document.

kit-auth: `isAllowedOrigin` and every state-changing route now also read Fetch Metadata, as the OWASP CSRF cheat sheet recommends: when `Sec-Fetch-Site` is present, any value other than `same-origin` is refused with `origin_not_allowed` (`same-site` too, since sibling hosts share a site). Without the header the `Origin` check is exactly as before. The OAuth endpoints take no cookie and do not go through it.
