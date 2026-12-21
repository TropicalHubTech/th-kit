---
"@tropicalhub/kit-auth": patch
---

An app whose registration lists grant types this server never issues, such as Claude's `urn:ietf:params:oauth:grant-type:jwt-bearer`, is no longer refused. Those grant types are ignored, because the token endpoint only answers `authorization_code` and `refresh_token`. A registration must still include `authorization_code`.
