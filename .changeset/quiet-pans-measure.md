---
"@tropicalhub/kit-auth": patch
---

Timings measured again after the security fixes, on the same machine. A code request got slower: p50 from 3.4 ms to 5.1 ms, p99 from 4.4 ms to 6.5 ms, and from 290 to 194 per second one at a time, mostly because it now commits three transactions instead of two (the new one counts the hourly mail ceiling). `authenticate` did not change beyond run-to-run noise (p50 103 µs on Postgres, 1.2 µs on the memory store). Documentation only, no code change.
