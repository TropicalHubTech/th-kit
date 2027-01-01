---
name: th-staging-preview
description: Preview created along with the pull request to the homolog (staging) branch. Use when opening, updating or merging a PR to homolog, when testing a change before the merge, or when you notice that the repository does not publish a preview on that PR.
---

# Staging PR preview

A pull request whose base is `homolog` publishes a preview of that commit. The preview uses staging services and data, never production. The address is on the PR itself (workflow comment or check), changes on every push and disappears when the PR is closed or merged.

## Test at that address

Before merging, walk through the flow the change alters on the preview, as the person who will validate it would, plus one path that is not the happy one (empty, error, repeat, boundary value). The published commit has to be the commit under test. A preview of an earlier commit does not count.

Localhost and the shared staging host do not prove the PR. The shared host still runs the last merge.

If the preview screen calls the shared API, a change that exists only in the API's PR does not show up on that screen. Prove the side the preview covers and say which side was left out. When the flow only makes sense with both sides, the screen preview points to the API preview, or the API is already in staging.

## Repository without a preview

If no workflow publishes a preview on pull requests to `homolog`, create one in the same delivery: build of that commit, comment on the PR with the address, update on every push, removal on close or merge, staging services and never production. Without it, do not declare the flow tested in the integration environment.

## Merge

Required checks green and the preview of the current commit exercised: merge into `homolog` by the Git rules already in force (merge commit or rebase, never squash, never `--admin`, never production).
