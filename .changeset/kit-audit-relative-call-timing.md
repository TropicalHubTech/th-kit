---
"@tropicalhub/kit-audit": patch
---

With the device group `correlation` on, a call written as `fetch("/api/orders")` never found its own timing, which the browser names with the full address: the minute lines had no server nor device time (`srv*`, `dev*`) and the verdict of the bottleneck stayed indeterminate for almost every application. The addresses are now compared in full and without the hash. Nothing to change in the application.
