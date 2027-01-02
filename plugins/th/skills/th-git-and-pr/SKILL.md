---
name: th-git-and-pr
description: >-
  Tropical Hub git and pull request workflow: a worktree for every change and its removal, one PR per repository and per round, when to split, local gates, merge without squash, what to do after the merge and which branches are never deleted. Use when committing, opening, updating or merging a PR, opening or removing a worktree, before the first edit of any change, or deciding whether to split the delivery into more than one PR.
---

# Git and PR

## Worktree: open one for every change, and remove it

- **Before the first edit, open a worktree** on a new branch, from the updated integration branch: `git fetch`, then `git worktree add <folder> -b <branch> origin/<integration branch>`. One subject, one branch, one worktree, so that sessions and agents never write over each other and the main folder stays clean. Each subagent that edits gets its own.
- Folder: the place the repository already uses; without one, `.claude/worktrees/<subject>`, ignored by git. Never a temporary folder, which is erased with the work in it. Give it its own ports and test database.
- No worktree for reading only, in a folder without git, when the session already runs in one, or when the person asks to work in the main folder.
- **Removing it matters more than opening it.** Whoever opened it removes it in the same session, as soon as its work is merged or dropped; while a PR waits for someone, the branch is pushed and the worktree already goes. In this order:
  1. `git status --porcelain` is empty, and no ignored file made by hand would be lost (`git status --porcelain --ignored`).
  2. Every commit is on a branch that stays: merged or pushed. What cannot be pushed keeps its local branch. Work is only dropped when the person says so.
  3. Its processes are stopped and its test database is gone.
  4. `git worktree remove <folder>`, without `--force`: a refusal means there is something to look at. Then the branch, if it was merged, and `git worktree prune`.
- **No delivery ends with a worktree left behind.** Before the last message, run `git worktree list`: each one this session or its agents opened is gone, or the message says which stays and why.
- A worktree someone else opened is not removed: list it, with size and state, and ask.

## Commit, PR and merge

- **One PR per repository and per round**, even with different subjects; the body has the sections `## O que muda` (what changes) and `## Como testar` (how to test). Split only if the deploy requires different repositories, for urgency, for the risk of an isolated revert or for a large conflict.
- A subagent does not open a PR for its slice: the main session integrates.
- Local gates first and a single push (verification in `th-tests-ci`).
- A PR to `homolog` publishes a preview of that commit; test the flow on it before merging, and create the preview in the same delivery if the repository does not publish one yet (`th-staging-preview`).
- **A merge is never a squash:** `gh pr merge <n> --merge` or `--rebase`. The remote blocks merge commits: tell the user.
- Checks green on the integration branch: merge without asking. Never to production without an order.
- **`--admin` only by delegation of whoever owns the repository:** they put `TH_OWNER_MERGE=1` in the `env` of their own `~/.claude/settings.json`, never in the one of a project, and no agent turns it on by itself. Then, with every required check green and the order to deliver given: `gh pr merge <n> --merge --admin --match-head-commit <full sha>`, with the commit that was checked. Without it, leave the command ready for the person.
- **After the merge:** update the integration branch, remove the worktree (without `--force`), delete the remote branch and the local one (`-D` only with the PR `MERGED`).
- `master`, `main` and `homolog` are never deleted.
- Commits and PRs in the repository's language.
