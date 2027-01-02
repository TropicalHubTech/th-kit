# Claude Code annex

Complements the core with Claude Code tools. Deferred tool: load it with `ToolSearch` before using it.

The skills and agents come written in the project (`.claude/skills`, `.claude/agents`) or from the `th` plugin, and then they appear with its prefix (`th:th-ui-screens`, `th:designer`). Where the text gives only the name, it is the same thing.

## Hooks (they come with the skills; they do not run in a cloud project thread)

- `guard-commands.sh` (Bash): refuses the irreversible commands of the core. The model can slip past prose; not past the hook.
- `ram-watch.sh` (prompt, Bash, Agent, Workflow, Task): reports memory, silent above 6 GB. Needs `jq` and `/proc/meminfo`; without them, measure by hand (`free -m`, `vm_stat`) against the levels in `th-session-hygiene`.
- `test-on-edit.sh` (Edit and Write of the main session): runs in the background only the tests of the edited file and speaks only if they fail; a subagent runs its own gates. It does not replace the final verification; the full suite on every edit costs more than it protects. `TH_TEST_ON_EDIT=0` turns it off.
- `interface-rule.sh` (Edit and Write, only in the plugin; in the project it is the rule `.claude/rules/th-interface.md`): on the first screen file of the session, brings the summary of the interface rules.
- `quality-profile.sh` (session start): reminds you to write the `Quality profile` in a repository with AI that does not have it yet. Codex and Grok follow the core rule, without the notice.
- `kit-updates.sh` (session start): once a day, tells which `@tropicalhub/*` kits of the project have a new version. `TH_KIT_UPDATES=0` turns it off.
- `skill-updates.sh` (session start): once a day, tells that the skills written in the project have a new version, for you to update them on your own at the start of the delivery. In the cloud the same rule holds, written in `AGENTS.md`. `TH_SKILL_UPDATES=0` turns it off.

## Subagents and effort

Opus only for design and for the `judge`, `scout` on Haiku with `low` effort and the rest on Sonnet; Opus and Sonnet at `high`, set in the `effort` of the agent's frontmatter and in `modelSettings` of `settings.json`. A model name is a suggestion: without the slug, use the equivalent family with the same effort. An agent without its own `effort` (`general-purpose`, `Explore`, `Plan`) gets `effort` in the call; without its own model, it falls to Sonnet through `CLAUDE_CODE_SUBAGENT_MODEL` in the `env` of `settings.json`. Delegation and briefing: `th-delegation`.

## Optional tools

- **Chrome:** last resort, only for what neither CLI nor API reaches; without the extension, Playwright, saying what you did not see. On Linux, extension disconnected with Claude Desktop installed: its manifest in `~/.config/google-chrome/NativeMessagingHosts/` (`com.anthropic.claude_browser_extension.json`) takes the place of Claude Code's; rename it, restart Chrome and give the name back.
- **MCP:** Hugeicons (`https://mcp.hugeicons.com/mcp`) and AWS (`uvx mcp-proxy-for-aws@latest`) are optional and stay in each person's configuration; the plugin does not install them.
