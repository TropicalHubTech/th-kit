# Queue comparison (isolated install)

This directory exists only for `bun run bench:compare`. It has its own `package.json` and `bun.lock` and is **not** a workspace of
the kit: `graphile-worker` and `pg-boss` are installed here, never as a dependency of any kit package. The scripts here are
driven by `scripts/bench/compare.ts`.

- `worker.ts <tool>`: one worker process (no-op job, concurrency from `CONCURRENCY`, pool sized `CONCURRENCY + 4`).
- `producer.ts <command> <tool> ...`: schema setup, backlog insert, rate-limited enqueue, enqueue throughput.

Tools: `kit` (kit-queue), `graphile` (graphile-worker), `pgboss` (pg-boss). Versions are pinned in `package.json`.
