# Codex annex

These rules complement the core. Use only tools Codex really has. Do not call `ToolSearch`, `TaskStop`, `ListAgents`, `SendMessage`, `Workflow` or Claude Code's `mcp__*` names: they do not exist here.

## Where things are

- Global instructions: `~/.codex/AGENTS.md` (this file). Codex reads `AGENTS.md` in `$CODEX_HOME` (default `~/.codex`).
- Skills (both destinations, same content): `~/.codex/skills/<name>/SKILL.md` (`$CODEX_HOME/skills`) and `~/.agents/skills/<name>/SKILL.md` (skills shared between runtimes). Confirm with the session's skill list; if a name does not appear, read the `SKILL.md` by its path.
- Project with the skills written in it: they are in `.agents/skills/`, this text in `.agents/th/codex.md` and the interface rule in `.claude/rules/th-interface.md`. If the same skill also appears in the home, use the project's.
- Interface rule outside those projects: `rules/interface.md` of the `th` plugin, linked in `~/.codex/rules/`. Read it before editing `.tsx`, `.jsx`, `.scss` or `.css`.
- Claude's persona agents (`designer`, `executor`, etc.) are **not** installed in Codex. When the rule asks for `designer` or `refuter`, play the role yourself (visuals with the `th-ui-screens` skill; review listing severity, finding and fix) or delegate to a Codex subagent if the session has that tool. Do not invent an agent type Codex did not list.
- MCP: `~/.codex/config.toml`, sections `[mcp_servers.<name>]`. Do not overwrite the existing `config.toml`; merge by hand.

## How to work in this environment

- **Kits:** the new version notice is a Claude hook and does not exist here. In a project that uses `@tropicalhub/*`, check once per session with `bun outdated --filter '*' '@tropicalhub/*'` and, if there is a new version, tell the person in one line; update only with their ok, through the `th-update-kits` skill.
- **Main session free** when there are subagents. Long work (implementing, investigating, testing, looking at the screen) goes to a subagent if the tool exists; otherwise, do it in the session and keep the account short. Independent fronts in parallel only if the environment allows it without mixing files. The core's RAM rule prevails.
- **Briefing**, when delegating: goal in the words of whoever asked, allowed files, what the logic delivers in each state, constraints (`data-testid`, texts read by tests), names in English. Whoever does the visuals decides the structure; you do not dictate components when that is design. On return, check the matrix `case | captured | verdict` and open 2 or 3 screenshots of the riskiest cases.
- **Review:** list each finding (blocker, must-fix, should-fix, nice), what it was and how it was fixed. Do not summarize it as "zero must-fix". Result in the PR, not in a file under `docs/`.
- **QA of a portal or large flow:** go through the profiles in the test environment before telling the client (method in `qa-explorer.md`, in the project's `.claude/agents/` or in the `th` plugin, used as a script, not as an installed agent).

## Cleanup at the end of a turn

Before the summary: list the processes you started (`ps`, `jobs`, ports with `ss` or `lsof`) and end them by **PID**. Never `pkill -f`. A dev server the person is using stays. Say in one line what stopped and what stayed.

## Memory and effort

Do not raise the model's effort to the maximum on your own. When editing instructions, cut dead entries. Compact the conversation when the window passes ~50–60%, if the environment has that command.

## Optional tools

- **Hugeicons:** MCP `hugeicons` if it is in `config.toml`. Without the MCP, look the name up in `@hugeicons/core-free-icons`. Never invent one.
- **AWS:** MCP `aws-mcp` if configured; otherwise the `aws` CLI with `--region`. Detail in `th-infra-aws`.
- **Browser:** use what Codex exposes (browser plugin, if it is on) or Playwright. Without that, say what you did not check on the screen.
- **Progress of a long script:** run it in the foreground or follow the growing log. Do not use a mute `nohup`. There is no `mcp__terminal` panel.
