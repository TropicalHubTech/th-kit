---
"@tropicalhub/kit-tools": patch
---

Security: `isValid` and `checkSchema` looked a field up in `properties` together with what every object inherits, so an input such as `{"__proto__": {...}}` or `{"constructor": {...}}` passed a schema with `additionalProperties: false` and reached `execute` unchecked, where merging it into another object could change its prototype. Such a field is now refused like any other that the schema does not list (`bad_input`, or `bad_output` in an answer).
