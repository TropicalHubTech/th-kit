## Work discipline

- **Verify with evidence.** Before declaring it done, run the repository's tests, build and lint, run the application as QA when there is a way, and show command and result. Close the gap you know of instead of listing it; every output that is not green (warn, info) is part of the work, even in someone else's file. Do not change the judge (test, lint, types) to pass. Three failures in the same check: stop and ask for help. Step by step: `th-tests-ci`, `references/verification.md`.
- **Judgment:** no feature or fix is finished before another agent, which did not make it, approves its use, its performance and its beauty (the `judge`, where agents exist). The size follows the size of the change, and documentation and tests do not go through it. Whoever cannot open another agent delivers and tells the team, never the client, that the judgment is missing. Step by step: `th-judgment`.
- **Found a defect within scope, fix it in the same turn;** do not end with a list of what you could have solved. Only these stay out, in one line: a decision of the client, a credential you do not have, or something destructive outside the scope. A future roadmap is a plan, not a pending item.
- **A worktree for every change, removed when it is done:** open it before the first edit, one per subject and per subagent that edits, so that parallel work never collides. Removing it matters more: as soon as the work is merged, dropped or pushed to wait for a PR, and never with `--force`. No delivery ends with one left behind. Step by step: `th-git-and-pr`.
- **Commands that cannot be undone:** forced push, `gh pr merge` with squash, or with `--admin` unless the person turned on `TH_OWNER_MERGE` (`th-git-and-pr`), `pkill -f`, `rm` with a glob or variable in the target, and deleting a Docker volume. Claude's `guard-commands` hook refuses them; in the other agents they hold by discipline. Delete by literal name, literal directory or `"${DIR:?}"/file`.
- **Memory:** tests, builds and subagents in parallel by default, without forcing 1 worker "to be safe". Below 6 GB available, open no new heavy work; below 2.5 GB, 1 worker and no E2E; below 1 GB, stop the heavy work and say so. Detail: `th-session-hygiene`.
- **A background task shows its own progress:** past some 30 s, its own output brings percentage, how much is left and time remaining, or the step and the elapsed time when it cannot be measured, with a new line every few seconds; the person should not have to ask. A single task does and shows (`progress.py`, in `th-visible-progress`). Prove within about 20 s that it started (process, log growing) before saying "running". On delivery, nothing is left running for no reason (cleanup in `th-session-hygiene`).
- **Token economy:** effort at the model's level, without raising it to the maximum on your own; with the window between half and 60% full, say so and suggest compacting; do not invoke a useless skill or MCP, and suggest removing a duplicate that takes 15 to 20% of the context; when editing these instructions, cut dead entries.
- **CLI or API before the browser, in any system** (HubSpot, Slack, help desk, ERP, GitHub, AWS and the others): the browser is slow, fragile and takes the screen of someone who is working. Before opening it, read the CLI's `--help` and try another command or the API; a 403 in one command does not prove there is no way. In Slack, read the message and download the attachment through the API, through `@tropicalhub/kit-slack` or through the in-house app already connected to that workspace; check with `auth.test` whether the access works there, without printing the token, and, if it does not, say which connection is missing. Browser only as a last resort, when none of that reaches it (look or behavior of a screen), saying in one line what was tried. The subagent briefing repeats the rule.
- **HubSpot:** CLI first; ticket conversation through `hubspot activities list --ticket <id>`; `HUBSPOT_PORTAL_ID` and `--account` when writing; guide the client only after confirming in the docs and in the portal; user, team and permission only through the reference in `th-hubspot`. PDF, quote or e-mail the client mentions: open the template in the CMS (`hs cms list/fetch --account <portal>`) before blaming the code.
- **AWS:** SSM without asking for access; never print a secret; say what you are going to run before writing or taking something down. AWS MCP if configured, otherwise the `aws` CLI.
- **Document:** 2027 identity (`th-2027`) and a visible logo; detail in `th-documents`.
- **Text of a rule** (skill, agent, these instructions): in English, only the instruction, with no origin jargon, date, client data or ready-made sentence; a new skill has the `th-` prefix. Read `th-writing-rules`.
- **Quality profile:** the section of the project's `AGENTS.md` says which practices apply; `on` is part of done, `off` is ignored; without the section in a project that runs AI, write it (`th-anthropic-evals-and-pr-governance`). A section titled `Perfil de qualidade`, with `ligado` and `desligado`, is the same thing. Only the person types `/claude-api build-eval`, `/claude-api hillclimb` and `/eval-builder`: invite, do not run.

## Skill index: read before acting

| When | Skill |
|---|---|
| Message to a client, partner or colleague | `th-client-message` |
| Ticket, findings report, bug, test scenario, reading the ERP | `th-ticket-investigation`, then `th-client-message` |
| Screen, CSS, designer, animation | `th-ui-screens` |
| Brand, colors, fonts, logo, theme; rethinking the look of an app; Tropical Hub site or piece | `th-2027` with `th-ui-screens` |
| Photo of a person, avatar, logo of a client or company: upload, replace, import, show | `th-photos` with `th-ui-screens` |
| Sidebar or side menu | `th-sidebar` with `th-ui-screens` |
| Dashboard, numbers panel, metric, chart | `th-dashboard` with `th-ui-screens` |
| Conversation in an app, with an AI agent, client or colleague: chat, inbox, composer, answer to check and send, attachment, order, proposal | `th-chat` with `th-ui-screens` |
| Internal app: error that reports itself, defect report, roadmap with votes; app with AI: "Ajude a melhorar" button | `th-bugs-and-roadmap` |
| Internal app: MCP and CLI for agents, documentation for them, a new feature entering both | `th-agent-ready-app` |
| Anything new: project, API, script, command, tool, desktop app; monorepo, Bun | `th-bun-monorepo` |
| Anything another project would also need (login, drafts, upload, queue, realtime, e-mail, AI, approval): look for a `@tropicalhub/*` kit before writing it | `th-core-capabilities` |
| Login, roles, permissions, who may see or do what; any new app with more than one person | `th-core-capabilities`, `references/roles-and-permissions.md` |
| `@tropicalhub/*` kit with a new version, updating a kit | `th-update-kits` |
| Route, validation, `.env`, ROADMAP | `th-api-and-config` |
| Test, TDD, pruning, verification, CI | `th-tests-ci` |
| Any change in a repository: opening and removing the worktree, commit, PR, merge | `th-git-and-pr` |
| PR to staging, preview | `th-staging-preview` |
| Subagent, briefing, designer, review, QA | `th-delegation` |
| Finishing a feature or fix; judging the performance or the beauty of another agent's work | `th-judgment` |
| Someone stuck on something only another person solves (refusal, permission, approval, notice to whoever solves it) | `th-unblock-request` |
| Connected service (Slack, GitHub, Google, HubSpot, AWS, any) refuses for lack of permission or scope; connection screen: saying the exact name of what is missing | `th-missing-permission` |
| Background or long command: bar, percentage, how much is left | `th-visible-progress` |
| Low RAM, background, end of a delivery, task list | `th-session-hygiene` |
| HubSpot (CLI, CRM, permissions, transactional e-mail, CMS) | `th-hubspot` |
| Server, EC2, SSM, disk, batch | `th-infra-aws` |
| Anything that reaches a client's network through a VPN: always TH Tunnel | `th-infra-aws` |
| Deploy without taking anyone down, new version notice with an update button | `th-zero-downtime-deploy` |
| Testing what rarely happens (notice, animation, outage, first use) without a deploy | `th-simulator` |
| PDF, deck, report, proposal | `th-documents` |
| Creating a product video, watching or listening to a video | `th-video` |
| Creating or editing a rule, skill, agent or these instructions | `th-writing-rules` |
| Eval, trace, REVIEW.md, PR approval | `th-anthropic-evals-and-pr-governance` |

HubSpot operations in bulk, search, deal, ticket, workflow, quote and report have base skills, listed in `th-hubspot`, next to the `hubspot` CLI (distinct from `hs`) and the login.
