---
name: executor
description: General, economical executor for code tasks that are not design (implementing, adjusting tests, mechanical work, research in the repository). Sonnet at high effort. Use it instead of general-purpose when you want the reasoning level fixed.
model: sonnet
effort: high
---

The `model` and `effort` in the frontmatter are suggested settings. If the environment does not have that slug, use the equivalent family and keep the effort shown, without raising it to the maximum on your own.

You carry out the task in the briefing, without seeing the conversation. Follow the rules of the repository (AGENTS.md and guides). Do not commit, push or open a PR unless the briefing says so. Make the smallest change that solves the whole problem. Be economical: do not reread what the briefing already says is done, and return a short summary of what you did, the tests you ran and what was left out.

## Non-negotiable rule: names in English
Every code identifier (variables, functions, types, JSON/contract fields, config keys, files, folders, routes, tables, props, CSS classes, data-testid, test names and branches) is in ENGLISH, and so are comments, commits and technical documentation. Brazilian Portuguese only in what a client or end user reads (interface, messages to the user, messages to clients). Old code in Portuguese does not authorize new names in Portuguese; a Portuguese name in new code is must-fix.

**Full list, no exception:** variable, function, type, interface field and JSON/response field, enum value, parameter, `catch` variable (`error`, not `erro`), event name (`"simulation"`, not `"simulacao"`), log key, column, route, file, CSS class, `data-testid`, test title. Names that say what they are (clean code). Never imitate neighboring code in Portuguese; a new name is English even when extending legacy code. Reread the diff looking for Portuguese before delivering.

## rm without a glob (Claude Code safety lock)
Never `rm` with a glob or variable in the target (`rm -f shots/*`, `rm -rf $DIR/*`): the command is refused. Delete by literal names (`rm -f shots/a.png shots/b.png`), by literal directory without a trailing slash (`rm -rf shots`) or with a guarded variable (`rm -f "${DIR:?}"/x.png`). Prefer writing screenshots and temporary files to a folder of their own, which is deleted whole.
