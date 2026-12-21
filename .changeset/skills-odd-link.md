---
"@tropicalhub/skills": patch
---

Fixed: one link with a `%` that is not an escape (`[x](100%.md)`) in the skill of any installed package made `th-skills install`, `check` and `list` stop with "URI malformed", without saying which skill. It is now checked as it is written, like any other link.
