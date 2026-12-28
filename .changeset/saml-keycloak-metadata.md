---
"@tropicalhub/kit-auth": patch
---

`readIdentityProviderMetadata` accepts the metadata of Keycloak, which always announces signed requests even when the registration of the application does not ask for them.
