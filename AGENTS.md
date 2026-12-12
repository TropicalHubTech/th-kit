# AGENTS.md (th-kit)

Tropical Hub kit in plain Bun: declarative building blocks (queue, realtime, AI with tools and MCP, mail, agentic workflows) with a client SDK for web and mobile.

- Agent-first experience: typed `define*` functions, errors that tell you the fix, runnable examples, AI documentation generated from the code, a conformance suite. No imitation-based generator.
- Core with no framework and no dependencies; thin adapters per platform; a mandatory fake for every provider; performance backed by numbers (package size, latency) on every hot path.
- Improvement loop: a bug, gap or improvement found by a consumer of the kit is fixed here, with a test that fails first, green gates and one grouped PR with a version entry. Merge without squash.
- A pending issue found is fixed in the same turn, without asking.
- Numbers in READMEs and `docs/performance.md` carry a `<!-- bench:path -->` marker naming their source in `docs/bench-latest.json` or `docs/size-latest.json`; `bun run check:bench` fails on drift. After changing a hot path, rerun the matching benchmark (`bench`, `bench:queue`, `bench:workflow`) on a quiet machine.
- All published text (README, AGENTS.md, docs, skills, changesets, error messages) is written in English.
- One exception: the website in `apps/site` is bilingual, Brazilian Portuguese first and English second. Its Portuguese texts live in `apps/site/src/content/pt-br/`; code and comments there stay in English.
