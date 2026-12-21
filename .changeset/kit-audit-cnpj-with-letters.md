---
"@tropicalhub/kit-audit": minor
---

The CNPJ issued since July 2026 may have letters (`12.ABC.345/01DE-35`), and the default redactor only knew the one made of digits, so the new ones reached the destination. Both are now redacted, with the check digits verified, and `isValidCnpj` accepts both.
