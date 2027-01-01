---
name: th-update-kits
description: >-
  How to check whether the Tropical Hub kits (`@tropicalhub/*`, such as kit-auth, kit-queue, and kit-mail) used in a project have a new version and how to update safely: read what changed, bump the version, apply the SQL, update the kit guide, and prove it with the tests. Use when the new-version notice appears at the start of a session, when the person asks whether the kits are up to date or asks to update a kit, and when a kit defect has already been fixed in a newer version.
---

# Updating a project's kits

A new kit version can change tables, login, or contracts. So the update starts only with the person's ok and goes on its own branch and pull request, never mixed with the task in progress.

## Check

At the project root, `bun outdated --filter '*' '@tropicalhub/*'` shows the installed and latest version of each kit. Nothing listed: everything is up to date. In a project that does not use Bun, run its package manager's `outdated`.

Tell the person what changed for this project, not the whole list, and whether there is a security fix. An outdated kit unrelated to the task does not interrupt it.

## Update

1. **Read what changed** between the installed and new versions at `https://raw.githubusercontent.com/TropicalHubTech/th-kit/main/packages/<kit>/CHANGELOG.md`. Look for contract changes, new tables, and requirements for anyone who wrote their own store. In `0.x` versions, the middle number can break the contract.
2. **Bump the version** in each `package.json` that declares the kit, with `bun add @tropicalhub/<kit>@<version>` in its folder (`-d` if it is a development dependency). `bun update` without `--latest` does not go from `0.3` to `0.4`. Kits that depend on each other are bumped together.
3. **Database:** if the kit ships a `sql/` folder, compare the file with what the project has already applied and carry the difference into a project migration. In production, the migration follows `th-zero-downtime-deploy`.
4. **Kit guide:** if the project keeps the kit skills in `.claude/skills` or `.agents/skills`, run `bunx @tropicalhub/skills install` at the root, so the guide matches the installed version.
5. **Prove it:** the project's types, lint, and tests, plus the screen or flow that uses the kit. If the project has its own store, run the kit's conformance suite.
6. **Pull request** with the before and after versions, what changes for the project, and what needs to run on the database.

Broken because of a kit defect: fix it in `th-kit`, through the improvement loop in `th-core-capabilities`, instead of working around it in the project.
