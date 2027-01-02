# Grok annex

These rules complement the core. Paths confirmed in the Grok Build documentation (skills, rules, agents, MCP). Do not call tools exclusive to Claude Code (`ToolSearch`, `TaskStop`, `ListAgents`, `SendMessage`, `Workflow`, `mcp__*`).

## Where things are

- Global rules: `~/.grok/rules/*.md`. This file is `~/.grok/rules/AGENTS.md`. Grok does **not** use `~/.grok/AGENTS.md` as a global instruction; house rules stay in `$GROK_HOME/rules/` (default `~/.grok/rules/`). In the project, it also reads `AGENTS.md` and `CLAUDE.md` of the working folder.
- Project with the skills written in it: skills in `.claude/skills` and `.agents/skills`, agents in `.claude/agents`, rules in `.claude/rules` and this annex in `.grok/rules/th-grok.md`. Grok only reads that in a trusted folder (`grok --trust`).
- Path rules, the same as Claude's and Codex's: the other `*.md` in `~/.grok/rules` (for example `interface.md`). `AGENTS.md` in this folder is the global annex, not a path rule.
- Skills (priority in the home: `~/.grok` above `~/.agents`, `~/.claude` and `~/.cursor`): `~/.grok/skills/<name>/SKILL.md`. The installer also mirrors them in `~/.agents/skills` for the other runtimes. Confirm with `grok inspect` (Skills section).
- User agents: `~/.grok/agents/<name>.md`, invoked with `spawn_subagent` / `--agent`. The installer links the agents of the `th` plugin there. An unknown type fails with the valid list: use only the installed names (`designer`, `judge`, `executor`, `scout`, `risk-reviewer`, `refuter`, `qa-explorer`) or the built-in ones the session lists.
- MCP: `~/.grok/config.toml`, sections `[mcp_servers.<name>]`. Do not overwrite `config.toml`; merge by hand or use `grok mcp`.
- Hooks: JSON files in `~/.grok/hooks/`. The RAM watch of this package is a bash script made for Claude's `settings.json` (`/proc/meminfo` + `jq`). In Grok it is not registered automatically. On Linux, you can point a `UserPromptSubmit` hook at the same script if you want the notice; on macOS the script exits in silence. Without the hook, apply the core's levels by hand (`free -m` or `vm_stat`).

## How to work in this environment

- **Kits:** the new version notice is a Claude hook and does not exist here. In a project that uses `@tropicalhub/*`, check once per session with `bun outdated --filter '*' '@tropicalhub/*'` and, if there is a new version, tell the person in one line; update only with their ok, through the `th-update-kits` skill.
- **Main session free.** Work that takes more than one or two calls goes to a subagent (`spawn_subagent`) of the right type: `executor` (code), `scout` (reading), `designer` (visuals), `judge` (beauty and performance of what is finished), `risk-reviewer` (risk), `refuter` (routine review), `qa-explorer` (large flow). Say in one line what you delegated. Independent fronts go out together, each with its files. The core's RAM rule prevails. Subagents off (`--no-subagents` or config): do it in the session.
- **Suggested effort:** design on the most capable model available with high effort; the rest with high effort, without raising it to the maximum on your own. The `model`/`effort` frontmatter of the agents is a suggestion: if the slug does not exist, use the equivalent family.
- **Briefing to the `designer`:** goal in the words of whoever asked, UI files only, behavior, what the screen shows, constraints, what the logic delivers in each state. The designer decides the structure. On return, check `case | captured | verdict` and open 2 or 3 screenshots. An adjustment goes back to the same agent, not redone by you.
- **Refuter:** list each finding (blocker, must-fix, should-fix, nice). Result in the PR, not in a file under `docs/`.
- **QA** of a portal or large flow before telling the client.

## Cleanup at the end of a turn

Before the summary: processes you started end by **PID** (`ps`, `jobs`, ports). Never `pkill -f`. A dev server in use stays. Say what stopped. A subagent that already returned its result does not need to go on.

## Optional tools

- **Hugeicons:** MCP `hugeicons` in `config.toml` (`url = "https://mcp.hugeicons.com/mcp"`). Without the MCP, look it up in `@hugeicons/core-free-icons`.
- **AWS:** MCP `aws-mcp` (stdio through `uvx mcp-proxy-for-aws`) if configured; otherwise the `aws` CLI. Detail in `th-infra-aws`.
- **Browser:** use the session's browser tools if they exist; otherwise Playwright, or say what you did not see.
- **Long script:** foreground or a growing log. No Claude terminal panel.
