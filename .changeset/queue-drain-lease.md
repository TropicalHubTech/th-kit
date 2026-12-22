---
"@tropicalhub/kit-queue": patch
---

Fixed: a worker asked to stop stopped renewing its leases at once, so a job that took longer than the lease to drain was recovered by another worker and ran a second time. Leases are now renewed until the running jobs end. The ticks of one recurring entry also share a concurrency key: a tick that outlasts its interval is never joined by the next one, on any worker (several workers, or two versions of an app overlapping during a deploy), and only one tick waits behind it. `QUEUE_GUARANTEES` names both, for a consumer to check before it overlaps two versions.
