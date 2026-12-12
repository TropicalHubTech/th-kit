# Improvement loop

Anyone who consumes the kit and finds a bug, a type gap, a bottleneck or an improvement **does not work around it in the project**: they fix it here.

## On demand

1. Reproduce it with a failing test in this repository.
2. Fix it in a worktree, with `bun run verify` green (types, lint, format, genericity, agent docs, tests with Postgres, size).
3. Touched a hot path (hub, loop, ledger, client, queue, workflow, MCP, mail)? Run the matching benchmark (`bun run bench`, `bench:queue` or `bench:workflow`), paste before and after into the description and commit the new `docs/bench-latest.json` with the numbers it changes in the READMEs and `docs/performance.md` (`bun run check:bench` fails until they match).
4. One PR per round, with a version entry (`bunx changeset`). Merge without squash.
5. The consuming project points to the fixed version (`bun link` while working, the published version afterwards) and runs its own suite against it.
6. Breaking a public contract requires a migration note and updating every known consumer in the same cycle.

## Weekly routine (described, not yet automated)

No scheduled automation that opens PRs has been created. When it is turned on, the routine is a weekly cloud agent (`schedule`) that runs this checklist in a clean worktree and opens **one** grouped PR if it finds anything:

| Step                | Command or criterion                                                                    | Action on failure                                                                               |
| ------------------- | --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Gates               | `bun install --frozen-lockfile && bun run verify`                                       | fix the cause; a flaky test is investigated, never retried or skipped                           |
| Size                | `bun run size`                                                                          | budget exceeded: find the cause; raise the budget only with a justification in the PR           |
| Performance         | `bun run bench`, `bench:queue`, `bench:workflow`; compare with `docs/bench-latest.json` | more than 20% worse in p99, events per second, memory per socket or loop step cost: investigate |
| Dependencies        | `bun outdated`                                                                          | update patch and minor with green gates; a major becomes a note                                 |
| Loose types         | search for new `any` and `as` in `packages/*/src`                                       | replace with a real type or justify in a short comment                                          |
| Agent documentation | `bun run docs:check`                                                                    | `bun run docs:agents`                                                                           |
| Consumers           | run the suites of the projects that use the kit against `main`                          | breakage: open the PR with the migration note                                                   |

Routine rules: it never changes a public contract without a migration note, never publishes a version on its own, never merges, and never runs without green gates.
