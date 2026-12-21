---
"@tropicalhub/skills": minor
---

Fixed: `th-skills install` on a fresh clone, before the package manager's install, took every committed skill for an orphan: it deleted them, emptied the block of `AGENTS.md` and answered done. A skill whose package is still declared in a `package.json` of the project is now kept, and the command exits 1 naming what to install first. `Discovery` gained `missingPackages`.
