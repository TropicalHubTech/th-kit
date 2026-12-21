---
"@tropicalhub/kit-audit": minor
---

The default redactor knew e-mails, phones and Brazilian documents, but not secrets, so the text of an error could carry one to the destination against the rule that a token, a password and a query are never recorded: `Failed to fetch https://user:pw@host/x?token=...` was written whole. An address inside any text now loses its user, query, hash and opaque segments, and `Bearer` credentials, signed tokens, keys with a known prefix and the value of `password=`, `\"token\":` and the like become `[segredo]`. New option `secret` in `createTextRedactor` (default on; `secret: false` keeps what it was) and its placeholder. An application with its own `sanitizeText` is not affected.
