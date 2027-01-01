---
name: th-git-and-pr
description: >-
  Tropical Hub git and pull request workflow: one PR per repository and per round, when to split, local gates, merge without squash, what to do after the merge and which branches are never deleted. Use when committing, opening, updating or merging a PR, cleaning up a worktree and branch, or deciding whether to split the delivery into more than one PR.
---

# Git and PR

- **One PR per repository and per round**, even with different subjects; the body has the sections `## O que muda` (what changes) and `## Como testar` (how to test). Split only if the deploy requires different repositories, for urgency, for the risk of an isolated revert or for a large conflict.
- A subagent does not open a PR for its slice: the main session integrates.
- Local gates first and a single push (verification in `th-tests-ci`).
- A PR to `homolog` publishes a preview of that commit; test the flow on it before merging, and create the preview in the same delivery if the repository does not publish one yet (`th-staging-preview`).
- **A merge is never a squash:** `gh pr merge <n> --merge` or `--rebase`. The remote blocks merge commits: tell the user.
- Checks green on the integration branch: merge without asking. Never `--admin`, never to production without an order.
- **After the merge:** update the integration branch, remove the worktree (without `--force`), delete the remote branch and the local one (`-D` only with the PR `MERGED`).
- `master`, `main` and `homolog` are never deleted.
- Commits and PRs in the repository's language.
