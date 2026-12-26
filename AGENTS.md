# AGENTS.md (th-kit)

Tropical Hub kit in plain Bun: declarative building blocks (queue, realtime, AI with tools and MCP, mail, agentic workflows) with a client SDK for web and mobile.

- Agent-first experience: typed `define*` functions, errors that tell you the fix, runnable examples, AI documentation generated from the code, a conformance suite. No imitation-based generator.
- Core with no framework and no dependencies; thin adapters per platform; a mandatory fake for every provider; performance backed by numbers (package size, latency) on every hot path.
- Improvement loop: a bug, gap or improvement found by a consumer of the kit is fixed here, with a test that fails first, green gates and one grouped PR with a version entry. Merge without squash.
- A pending issue found is fixed in the same turn, without asking.
- Numbers in READMEs and `docs/performance.md` carry a `<!-- bench:path -->` marker naming their source in `docs/bench-latest.json` or `docs/size-latest.json`; `bun run check:bench` fails on drift. After changing a hot path, rerun the matching benchmark (`bench`, `bench:queue`, `bench:workflow`) on a quiet machine.
- All published text (README, AGENTS.md, docs, skills of the packages, changesets, error messages) is written in English. The skills in `plugins/` are the exception: they teach the Tropical Hub team, in Portuguese.
- `plugins/` is the Claude Code marketplace of the team (`th` for every project, `th-rotina` for who runs projects). This repository is public: no client, person, id, domain or address goes in there. After editing `plugins/th/instructions/`, run `bun run plugins:build`; `bun run plugins:check` guards the rest. Plugins carry no `version`, so every commit on `main` reaches the projects.
- `plugins/support/<name>/SKILL.md` is not a plugin: it is what the agents of the support app follow in a ticket, for every client. The app reads the folder from `main` by itself every few hours, so a merge changes how they work. One file per skill, with `name`, `description` and `agent` (who follows it) in the header. These agents only read what they are given: no command, tool, path or skill of the team in the text. When a rule of `plugins/th/skills` with the same name changes, look at whether this one has to change too.
