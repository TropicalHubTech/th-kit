# @tropicalhub/skills

## 0.2.1

### Patch Changes

- f889360: The documentation now teaches `bunx @tropicalhub/skills install`, which also works in a project that has not installed `@tropicalhub/skills` yet.

## 0.2.0

### Minor Changes

- cbd8de2: Fixed: `th-skills install` on a fresh clone, before the package manager's install, took every committed skill for an orphan: it deleted them, emptied the block of `AGENTS.md` and answered done. A skill whose package is still declared in a `package.json` of the project is now kept and shown as `kept`, naming what to install first, and the block of the instruction files is not rewritten with an incomplete list. The command still exits 0, so a `postinstall` in an install that skips the devDependencies keeps working; `th-skills check` reports it and exits 1. `ActionKind` gained `kept`. `Discovery` gained `missingPackages`. The README now says to declare `@tropicalhub/skills` in `dependencies` when an install skips the devDependencies.

### Patch Changes

- 1ef420a: Fixed: one link with a `%` that is not an escape (`[x](100%.md)`) in the skill of any installed package made `th-skills install`, `check` and `list` stop with "URI malformed", without saying which skill. It is now checked as it is written, like any other link.

## 0.1.2

### Patch Changes

- 4a84d75: The `AGENTS.md` guide shipped in each package, and the `llms.txt` and `llms-full.txt` generated from it, are now written in English, like the rest of the published text.

## 0.1.1

### Patch Changes

- more precise skills and docs
