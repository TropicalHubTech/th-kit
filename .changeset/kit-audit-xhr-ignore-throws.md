---
"@tropicalhub/kit-audit": patch
---

An `ignoreUrl` that threw (an address it could not parse, for instance) made `XMLHttpRequest.send` throw into the application, so the call was never made; with `fetch` it already went through. The call now goes on and is only left out of the record.
