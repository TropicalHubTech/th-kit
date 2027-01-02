---
name: th-bun-monorepo
description: >-
  Everything Tropical Hub creates runs on Bun, always on its latest version: project, API, service, worker, front end, library, script, command, CLI, automation, desktop app. Covers how to keep Bun current, the real monorepo (apps and packages, a single bun.lock, workspace:*, catalog, a shared contract package), plain Bun.serve with no Hono, Express or other framework, minimal files, proven commands (install, check, fmt, lint, test, build, filter), allowed exceptions and pitfalls. Use ALWAYS before creating anything new that runs code, even a single script, and when touching folder structure, package manager, workspaces or CI of a Bun project, or answering "como montamos isso", "cria um script", "cria um comando".
---

# Everything new is in Bun, on the latest version

One ecosystem only. Do not mix in tools where Bun already delivers: no npm, pnpm, yarn, Node, ts-node, tsx, nodemon, Jest, Vitest, Hono, Express, Fastify, Turborepo, Nx, Lerna, esbuild, Vite, or webpack in a new project. For details of a Bun API that this skill does not cover, see `references/bun-runtime.md` and the official documentation (bun.com/docs).

An existing project on npm, pnpm, yarn, or in separate repositories is not migrated on your own initiative: say in one line that it diverges from this skill and follow its conventions. New code inside it follows its conventions.

## Always the latest Bun

1. **Before creating anything, run `bun upgrade`.** It installs the latest stable release and changes nothing when the machine is current. Bun missing: `curl -fsSL https://bun.com/install | bash` (Windows: `powershell -c "irm bun.com/install.ps1 | iex"`). Installed by a package manager (Homebrew, Scoop, mise), update through it. Offline or refused: go on with the installed version and say so in one line.
2. **Record the version that resulted** (`bun --version`) in `packageManager` of the root `package.json` (`"bun@<version>"`), in CI and in the README, so that every machine and the runner use the same one.
3. **Working in a project that already uses Bun:** if the recorded version is behind, updating it is a commit of its own, with the whole verification green. Do not mix it with the delivery.

The commands below were proven on Bun 1.5.0. On a newer version, check `bun <command> --help` before relying on a flag.

## What counts as new

Anything that runs code: a project, but also a loose script, a command, a CLI, a scheduled job, a test helper, a development tool.

- **Script or command:** TypeScript run by Bun (`bun scripts/<name>.ts`), with `Bun.$` for shell commands and `Bun.file` for files, exposed in `scripts` of `package.json` under an English name (`bun run <name>`). No new Python, Node or long bash script for what Bun does. A few lines of `sh` are fine where Bun cannot be assumed to exist: an installer, a git or agent hook, a container entrypoint.
- **Host with its own runtime** (Electron, HubSpot serverless functions, browser extension, a cloud function without Bun): the code runs on the host's runtime, and Bun remains the package manager, the script runner and, where it fits, the bundler. Use the host's build tool only if Bun does not cover it, and say why in one line.
- **Single file or small tool:** it does not need a monorepo. It becomes one when the second app or package appears.

## A real monorepo

"Real" means that all the project's code lives in a single repository, split into packages that declare dependencies on each other, with a single `bun.lock`. It is not a folder holding several unrelated projects.

- `apps/*`: what runs (API, front end, worker, scheduled jobs). No app imports another app.
- `packages/*`: what is shared. Apps depend on packages; packages depend on packages; never on an app.
- Root: `private: true`, `workspaces: ["apps/*", "packages/*"]`, `catalog` with the shared versions, scripts that delegate with `bun run --filter`, `bunfig.toml`, a `tsconfig.json` with references only, `bun.lock`, `.gitignore` (with `node_modules`, `dist`, and `.env*`), `ROADMAP.md`, and `AGENTS.md`. The root has no business code and declares no runtime dependency.
- Package names are scoped to the project (`@<project>/<package>`), in English. Internal dependencies are always `workspace:*`. A version shared across packages (TypeScript, Bun types) goes in the root `catalog` and is referenced as `catalog:`.
- Packages that almost every project has:
  - `packages/contract`: the contract between API and front end. Request and response schemas (`zod`), types inferred from them, stable error codes, business rule constants. The package's only dependency: `zod`. This is the "one rule, one source" of the `th-api-and-config` skill: API and front end import from here, nothing is copied.
  - `packages/config`: `tsconfig.base.json` and any shared configuration.
  - `packages/db`: only if there is a database; connection, migrations in `.sql` files, and queries. No ORM by default.
- An app where a person signs in is born with roles and permissions: the permissions are declared in the contract package, with `@tropicalhub/kit-access` (`th-core-capabilities`).
- A TypeScript-only package (no build) points `exports` straight at the `.ts` file (`"exports": { ".": "./src/index.ts" }`). Without `exports` or `main`, the package resolves neither at runtime nor for types.
- Split into a package only when there is a second consumer or a real boundary of responsibility. The contract is the exception: it exists from day one.

Proven minimal files (adapt the names) are in `references/minimal-files.md`.

## Allowed exceptions (the only ones)

1. **Front end with Server Components: Next.js**, as `apps/web`. Bun has no SSR or Server Components, and the `th-ui-screens` skill requires Server Component pages. Next runs on Bun (`bun --bun next dev|build`), installed and versioned by Bun, and declares `transpilePackages` for the monorepo packages that are plain TypeScript. A front end that does not need SSR (internal dashboard, tool) can be a Bun app that uses HTML imports in `Bun.serve`; choose this only if the project does not need Server Components.
2. **Browser E2E: Playwright**, run with `bunx playwright`, only for critical flows (rules in `th-tests-ci`).

Lint is `bun lint`, native since Bun 1.5: no oxlint or ESLint. Rules go in `bunfig.toml` (`bun lint --init`) or through `--rule`; in `package.json`, the root script is `"lint": "bun lint --no-script"` (without `--no-script`, the script named `lint` takes precedence over the Bun command).

Validation: `zod`, declared once in `packages/contract`. The same schema produces the type (`z.infer`), the validation in the API and in the front end, the JSON Schema for tools and structured model outputs (`z.toJSONSchema`), and the API documentation. Each rule returns a stable per-field error code (the schema message is the code, never the screen text), and a single converter in the contract turns the `zod` error into the API error format, without echoing the value typed. Kit library cores remain dependency-free and receive a parse function, which the `zod` schema satisfies. Do not add another schema or validation library next to `zod`.

Any other runtime dependency needs a reason that Bun does not cover; state it in one line when you add it. Before adding a package, check whether there is a native API: HTTP and WebSocket server (`Bun.serve`), Postgres/MySQL/SQLite SQL (`Bun.sql`, `bun:sqlite`), Redis (`Bun.redis`), S3 (`Bun.S3Client`), password hashing (`Bun.password`, argon2id by default), cron (`Bun.cron`), shell (`Bun.$`), files (`Bun.file`, `Bun.write`), glob, YAML/TOML, testing, bundler, formatter, linter, and type checker.

## Adopted libraries: use them, do not rebuild them

Besides `zod` in the contract, whatever is an industry standard and not our differentiator is adopted off the shelf. What is distinctly ours (workflow engine, AI, queue, realtime, email, vault, orchestration) remains our own base in the kit (`th-core-capabilities`).

- **OpenTelemetry (API and SDK)** for traces and metrics in API, worker, and engine: one span per request, per workflow step, per model call, and per tool call, with latency, token, and cost attributes. An attribute never carries personal data, client message text, or secrets. The destination (OTLP endpoint) is the only environment variable for telemetry; without it, instrumentation stays off and breaks nothing. Instrumentation lives in its own package (`packages/observability`) and the apps only call it.
- **Sentry** for errors in production (API, worker, and front end), redacting personal data and secrets before sending. The project key is a secret and optional: without it, Sentry is off.
- **TanStack Query** in the front end (`apps/web`) for server state: cache by key, revalidation, and invalidation from realtime events, without recreating what is already on the screen (stability rule in `th-ui-screens`). UI-only state stays local.
- **Playwright** for E2E of critical flows (rules in `th-tests-ci`); lint with the native `bun lint`.

Before adding any other library, confirm that it is not one of our own capabilities and does not replace one of the above.

## Commands (all proven on the reference version)

| Purpose | Command |
|---|---|
| Install | `bun install` (local), `bun ci` (CI; fails with exit 1 if the lockfile is out of date) |
| Add a dependency to a package | `bun add <pkg>` inside the package folder; `--catalog` writes the version to the root catalog |
| Install a single app | `bun install --filter '@project/api'` |
| Run a TypeScript file | `bun src/index.ts` (no ts-node or tsx) |
| Run a script in all packages, in dependency order | `bun run --filter '*' build` |
| A single package | `bun run --filter @project/api test` |
| Type check the whole monorepo | `bun check` at the root, with a references `tsconfig.json` (or `bun check .`) |
| Type check tests while running them | `bun test --check` |
| Format / verify in CI | `bun fmt` / `bun fmt --check` |
| Lint | `bun lint` |
| Tests | `bun test` at the root finds the tests of all workspaces |
| Sharded tests in CI | `bun test --parallel --shard=1/2` (with `--timings=<file>` and `--update-timings` to balance) |
| Server build | `bun build --target=bun --outdir=dist src/index.ts` (workspace packages are bundled) |
| Single-file executable | `bun build --compile src/index.ts --outfile <name>` (about 105 MB) |
| Audit / outdated | `bun audit`, `bun outdated` |

Recommended root scripts: `typecheck` (`bun check`), `format:check` (`bun fmt --check`), `lint` (`bun lint --no-script`), `test` (`bun test`), `check:names` (check for Portuguese names, see `CLAUDE.md`).

CI pipeline for a new project: `bun ci`, `bun fmt --check`, `bun lint --no-script`, `bun check`, `bun test` (sharded if slow), build. Install Bun on the runner with the recorded version.

## Proven pitfalls

- **Linker:** in a new workspace the default is isolated: each package has its own `node_modules` with symlinks, and the root does not expose `@project/*`. This is what you want (it prevents importing what was not declared). Do not switch to hoisted to "make it work"; declare the dependency in the `package.json` of the package that uses it.
- **`bun check` requires `"types": ["bun"]`** in each app's tsconfig (and `@types/bun` in devDependencies). Without it, it fails with `Bun` not found and the `bun:test` and `bun:sqlite` modules missing, even when `tsc` passes.
- **`bun check` at the root without a tsconfig fails.** Create a root `tsconfig.json` with `files: []` and `references` to each package that has a tsconfig; then `bun check` verifies all of them like `tsc -b`.
- **A script named `check`, `fmt`, or `lint` in `package.json` takes precedence over the Bun command.** Use `bun check --no-script` or `bun lint --no-script` when you need the native command, and name the scripts `typecheck`, `format:check`, `lint`.
- **`bun run --parallel --filter` ignores dependency order;** `--filter` without `--parallel` respects it (the contract package finishes before its dependents). Do not use `--parallel` for builds.
- **`bun test --changed` does not follow imports across workspaces:** changing `packages/contract` does not run the apps' tests. In CI and before delivering, run the whole suite; `--changed` is only a local shortcut for changes inside one app.
- **`.env` is read from the directory where the command runs, not from the script's folder.** Run the app from inside its folder (the app scripts do this through `--filter`) or pass `--cwd`. Precedence: shell variable, `.env.local`, `.env.production|development|test` (by `NODE_ENV`), `.env`. In `bun test`, `NODE_ENV` is `test` and `.env.local` is not read.
- **Required variable:** the app checks it at boot and aborts with a clear message if it is missing (fail fast), in a single configuration file (lean `.env`, see `th-api-and-config`).
- **`bun fmt --staged` writes to the files and re-stages them;** to verify, use `--check`. `bun fmt` also reformats `package.json`. Without a `.gitignore`, git stages `node_modules`.
- **`bun fmt --init`** creates `bunfig.toml` with the `[fmt]` section; `bun fmt` also reads `.editorconfig` and Prettier and oxfmt configuration.
- **`bun add` inside an app writes only to that app's `package.json`** and to the lockfile; only the root has the `catalog`.
- **Next on Bun:** `bun --bun next build` compiles with Turbopack and consumes the workspace contract (with `transpilePackages`).

## API: plain `Bun.serve`

The code pattern, with routing, single error handler, invalid body, field validation, and test, is in `references/api-bun-serve.md`. Structure rules:

- **One `createApp(options)` factory** that returns the server, in its own file; `index.ts` only reads the configuration, calls the factory, and logs the address. The test calls the factory with port 0 and stops the server at the end.
- **The `routes` table, no custom router:** each route is a function or an object keyed by method. A function route accepts any method, so a route that changes data always uses the object form `{ POST: ... }`. A method that is not listed falls through to `fetch` (or an empty 404, never 405): the fallback `fetch` returns the standard 404 in the API error format, and 405 is our responsibility if the contract requires it.
- **Proven precedence:** a literal route beats `:param`, which beats `*`. A trailing slash does not match (`/a/b/` is not `/a/b`); `/users` without a slash does not match `/users/*`.
- **A single `error` handler** returns the API error format (`th-api-and-config`) with code `internal_error` and 500, and logs the exception without personal data. A database uniqueness violation reaches it as a generic 500 if nobody handles it: handle it at the write site and return the field code (`already_exists`), without echoing the value.
- **Request body:** `request.json()` inside `try/catch`; invalid JSON is 400 with its own code; valid JSON goes through the contract validator, and a failure is 422 with `fields`.
- **`request.params`** is typed by the route; do not use `as`.
- **Layers inside the app:** `routes` (HTTP, thin) call `services` (rules), which call `db`/`integrations` (I/O). Validators and types come from the contract, never declared in the route.
- **Passwords:** `Bun.password.hash` and `verify`; never store or log the value received.

## Database

`Bun.sql` for Postgres/MySQL and `bun:sqlite` for embedded SQLite, in `packages/db`. A migration is a numbered `.sql` file, plus a script that applies them in order and records what has already run; no ORM. Queries are always parameterized (template tag), never concatenated. API tests use in-memory SQLite when the rule does not depend on the SQL dialect, or the test environment's real database when it does.

## When creating a new project

1. Run `bun upgrade`. Also invoke `th-api-and-config` (contract, `.env`, `ROADMAP.md`) and, if there is a screen, `th-ui-screens`; `th-tests-ci` for the tests.
2. Create the root, `packages/config`, `packages/contract`, and the first app; run `bun install`, `bun fmt` (once, because the newly created files are not yet in the formatter's format), then `bun check`, `bun fmt --check`, `bun test`, and show the output before moving on.
3. Write `AGENTS.md` with the real commands (install, check, test, start each app) and the Bun version, and `ROADMAP.md`.
4. English everywhere (package, folder, file, route, column, command, script, flag, comment, commit, technical documentation); only screen text and messages to clients and end users are in Portuguese (Brazilian, with correct accents).
5. There is no in-house `bun create` template; assemble the project from the layout and minimal files in this skill.

## Review

In a PR or refutation: a lockfile from another package manager, a new script outside Bun without one of the reasons above, a Portuguese command, script or flag name, an API framework outside Bun, a runtime dependency with a native equivalent, a validation rule duplicated outside the contract, `--parallel` in a build, and imports between apps are **must-fix**; `--changed` as the only CI gate is **must-fix**; a script named `check`, `fmt`, or `lint` is **should-fix**.
