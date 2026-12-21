<div align="center">

# 🧠 @tropicalhub/skills

**One command puts the agent skills that ship inside `@tropicalhub/*` packages where Claude Code and other agents can find them.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/skills?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/skills)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/skills?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/skills)
[![node](https://img.shields.io/badge/node-%E2%89%A520-339933?style=flat-square&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![dependencies: 0](https://img.shields.io/badge/dependencies-0-success?style=flat-square)](https://www.npmjs.com/package/@tropicalhub/skills)

</div>

---

## ✨ Why

A library knows best how it should be used. So the library ships the **skill** (the instructions an AI agent reads), versioned together with the code. `th-skills` copies those skills into your project, so the agent always reads the guide that matches the version you installed.

- 📦 **Skills live inside the packages.** `node_modules/@tropicalhub/<pkg>/skills/<skill-name>/SKILL.md`, plus an optional `references/` folder.
- 🔁 **Idempotent and deterministic.** Run it twice, get the same files. Content hashes decide what changes.
- 🛡️ **It only touches what it created.** Every installed skill carries a `.th-skills.json` marker. A folder of yours with the same name is never overwritten (unless you pass `--force`).
- 🧹 **Self-cleaning.** Skills whose package left the project are pruned.
- 🧭 **Finds packages everywhere.** Hoisted `node_modules`, monorepo workspaces, and symlinked installs (Bun and pnpm layouts).
- 📝 **Keeps `AGENTS.md` and `CLAUDE.md` in the loop.** A delimited, compact block lists one line per skill (name, `package@version`, a trigger of up to ~100 characters) and tells the agent to load `.claude/skills/<name>/SKILL.md` on demand (only in files that already exist).
- 🪶 **Zero dependencies.** ESM, Node 20+ and Bun.

## 🚀 Install the skills

Run it in the project that depends on `@tropicalhub/*` packages, after your normal install:

```bash
bun add @tropicalhub/kit-mail      # or npm install
bunx th-skills install             # or: npx th-skills install
```

```text
installed .claude/skills/mail-usage
installed .agents/skills/mail-usage
updated   AGENTS.md
done: 1 skill(s), 3 change(s).
```

Installing the package (`bun add -D @tropicalhub/skills`) lets you call `th-skills` directly and from scripts.

| Command                     | What it does                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `th-skills install`         | Copies skills to `.claude/skills/` (Claude Code) and `.agents/skills/` (universal), prunes orphans, syncs the `AGENTS.md` / `CLAUDE.md` block |
| `th-skills list`            | Shows the skills found in `node_modules` and whether each one is installed                                                                    |
| `th-skills check`           | Exits `1` if installed skills are missing, edited, outdated or orphaned. Writes nothing                                                       |
| `th-skills validate [path]` | For authors: validates a skill, a `skills/` folder or a whole package                                                                         |

Options for `install` (and `check`/`list` where they apply):

| Option                          | Effect                                                                             |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| `--target claude\|agents\|both` | Where to install. Default `both`                                                   |
| `--global`, `-g`                | Use `~/.claude/skills` and `~/.agents/skills` (no pruning, no `AGENTS.md` changes) |
| `--dry-run`                     | Show the plan, write nothing                                                       |
| `--force`                       | Replace a same-name folder that `th-skills` did not create                         |
| `--no-agents-md`                | Do not touch `AGENTS.md` / `CLAUDE.md`                                             |

Exit codes: `0` ok, `1` problem found, `2` wrong usage. Colors only in a terminal; `NO_COLOR` is respected.

### In a monorepo: run it at the workspace root

Run `th-skills install` at the **root of the workspace** (where the root `package.json` with `workspaces`, the lockfile and `.git` are). The skills land in `<root>/.claude/skills` and `<root>/.agents/skills`, which is where an agent opened at the root looks for them, and the `AGENTS.md` / `CLAUDE.md` block of the root is updated. Packages installed in any workspace member (`apps/*`, `packages/*` and the declared patterns) are found from the root.

The root is the nearest folder going up from where you run the command that has a `.git`, a lockfile or a `package.json` with `workspaces`. So running from `apps/web` still installs at the workspace root, but a member folder that has its own lockfile or `.git` counts as a root of its own and gets its own `.claude/skills`, which an agent opened at the real root will not see. Run it at the root and check where it wrote (`installed .claude/skills/...` is relative to the root it chose).

## ✅ Keep it fresh in CI

`th-skills check` is read-only and fails when what is committed no longer matches `node_modules`, for example after a dependency bump:

```yaml
# .github/workflows/ci.yml
- run: bun install --frozen-lockfile
- run: bunx th-skills check # fails with exit 1 when skills are stale; fix with `th-skills install`
```

```text
outdated     .claude/skills/mail-usage: differs from @tropicalhub/kit-mail@0.4.0
stale: run `th-skills install` (after installing dependencies) and commit the result.
```

## 🪝 Optional: refresh on every install

In **your own project** (the one that consumes the packages), a `postinstall` script keeps skills current for the whole team without anyone remembering:

```json
{
  "scripts": {
    "postinstall": "th-skills install --no-agents-md"
  },
  "devDependencies": {
    "@tropicalhub/skills": "^0.1.0"
  }
}
```

An install that skips the devDependencies (a production image) keeps the skills of the packages it left out and still exits `0`. The script itself needs the command, though: if you run such an install, move `@tropicalhub/skills` to `dependencies`, or the shell will not find `th-skills` and the install fails.

Does any of your installs skip the devDependencies (`bun install --production`, `npm install --omit=dev`, a Docker image)? Then declare `@tropicalhub/skills` in `dependencies` instead: `postinstall` still runs there, and without the `th-skills` command it fails the whole install. The skills of packages left out are kept as they are.

Drop `--no-agents-md` if you want the `AGENTS.md` block refreshed too. Commit `.claude/skills` and `.agents/skills` (recommended, so agents work without an install step) or add them to `.gitignore` and rely on the hook.

## 🧱 What gets written

```text
your-project/
├── .claude/skills/mail-usage/
│   ├── SKILL.md
│   ├── references/api.md
│   └── .th-skills.json     <- { managedBy, package, version, skill, hash }
├── .agents/skills/mail-usage/   (same content)
└── AGENTS.md                <- only the block between the th-skills markers changes
```

```md
<!-- th-skills:start -->

## Agent skills (@tropicalhub)

- **mail-usage** (`@tropicalhub/kit-mail@0.3.0`): Use when sending e-mail ...

<!-- th-skills:end -->
```

Safety rules: copies are atomic (temporary folder and `rename`), nothing is written outside the project without `--global`, a symlink inside a skill that points outside it is an error, and two packages providing the same skill name is a clear error that writes nothing.

## ✍️ Publish a skill from your package

1. Put it in `skills/<skill-name>/SKILL.md` inside the package (extra detail in `skills/<skill-name>/references/`).
2. Add `"skills"` to `files` in `package.json`.
3. Validate before publishing.

```md
---
name: mail-usage
description: Use when sending transactional e-mail with the kit mailer, adding a template or choosing a provider.
---

# Sending e-mail

Steps, rules and links to [the reference](references/api.md).
```

```json
{ "name": "@tropicalhub/kit-mail", "files": ["dist", "skills", "README.md"] }
```

```bash
bunx th-skills validate packages/kit-mail
```

`validate` checks: `name` is kebab-case and equals the folder name, `description` is not empty and has at most 1024 characters, the body is not empty, relative links exist and stay inside the skill, `SKILL.md` has at most 500 lines (move detail into `references/`), and nothing looks like a secret. Put "when to use it" in the description: that is the line the agent reads to decide.

## 📚 Programmatic API

`discoverSkills`, `installSkills`, `checkSkills`, `validateSkillDir` and friends are exported for scripts and tests; see [AGENTS.md](./AGENTS.md).

## 🤖 For AI agents

This package is the installer of the agent skills of the other `@tropicalhub/*` packages; it ships no skill of its own. Run `bunx @tropicalhub/skills install` and every skill found in `node_modules` lands in `.claude/skills` and `.agents/skills`, with a compact index block in `AGENTS.md` / `CLAUDE.md`. `th-skills check` exits 1 when something is missing or stale. The package also ships `llms.txt`, `llms-full.txt` and an `AGENTS.md` with the full reference, generated from the code.

## 📄 License

MIT © Tropical Hub
