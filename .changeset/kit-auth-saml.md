---
"@tropicalhub/kit-auth": minor
---

`@tropicalhub/kit-auth/saml`: single sign-on by SAML 2.0 with one identity provider (Microsoft Entra ID, Google Workspace, Okta, ADFS). `defineSaml` takes the provider's metadata file, and `createSamlRoutes` mounts the start, the ACS and the metadata on `Bun.serve`. An answer counts only when the declared provider signed it, for this audience and address, in time, for an e-mail of `emailDomains`, and as the first reply to an open request of the same browser. Finding or creating the account stays in the application. Memory store, Postgres store (`/saml/postgres`, table `kit_auth_saml_requests` in `sql/auth.sql`), and a fake provider and `runSamlStoreConformance` in `/saml/testing`. It needs two optional peers, `@node-saml/node-saml` and `@xmldom/xmldom`; the rest of the package still has no dependency.
