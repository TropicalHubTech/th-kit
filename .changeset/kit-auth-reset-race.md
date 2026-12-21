---
"@tropicalhub/kit-auth": patch
---

A password reset now voids the other codes of the account, so of two resets made at the same moment with two codes only one succeeds and the other answers `invalid_code`. Before, the second one could still replace the password just set and end its session. A password change made from a session still never stops a reset by code.
