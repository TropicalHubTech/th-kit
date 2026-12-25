---
"@tropicalhub/kit-workflow": patch
---

Fixed: when the cost ledger could not be reached on the first agent stage after boot, every agent stage failed until the process restarted. The next stage now asks again.
