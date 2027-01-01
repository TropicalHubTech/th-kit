---
name: th-session-hygiene
description: >-
  Tropical Hub session hygiene: memory levels and what each one allows or forbids, proof that a background task really started, end-of-turn cleanup (agents, processes, monitors, tabs) and the task list. Use when running a build, tests, E2E, several subagents or a long script, when the RAM warning appears, when starting a server or monitor, before the final summary of a delivery and while maintaining the task list.
---

# Session hygiene

## Memory: parallel by default

Tests with the default number of workers (Vitest, Jest, Playwright 4 to 6), builds and lint in parallel, several subagents when the work is independent. Do not force `--workers=1`, `--runInBand` or a low `NODE_OPTIONS` to be safe: 1 worker only with shared state (database, port, file) or when the repository requires it.

Measure available memory (`MemAvailable` in `/proc/meminfo`, or `free -m`; on macOS, free plus inactive via `vm_stat`). In Claude the `ram-watch` hook measures and warns; in the other agents measure once before an E2E suite or several builds.

| Available | Level | What to do |
|---|---|---|
| above 6 GB | normal | parallel by default |
| below 6 GB | warning | do not start new heavy work; finish what is running |
| below 2.5 GB | critical | tests with 1 worker, no new subagent, no parallel build, no E2E or browser; reading, editing and `git` continue |
| below 1 GB | emergency | stop the heavy work now (build, tests, E2E, subagent, server you started) and tell the user |

When the warning appears, obey immediately and say in one line the level and what you reduced. Back above 6 GB, go back to parallel. Memory disappearing: find the process (`ps -eo rss,comm --sort=-rss | head`) and stop what is yours.

## Background task: prove it started

Within about 20 s: the process exists, the log grows, the first expected line appeared. Without that, do not say "running". Chaining with `&&` or `nohup`: check the prerequisites and run about 10 s in the foreground first. A monitor has a signal for failure and for hanging; silence is not success. The report contains only what you verified just now. Batch script: a start line and an exit code per step; the first failure aborts. What the person sees while waiting (bar, percentage, step): `th-visible-progress`.

## End-of-turn cleanup

Before the delivery summary, nothing is left running for no reason.

1. **Agents:** list the subagents (`ListAgents` or the notifications) and stop those that have already delivered or are waiting on a shell or background work of their own (`TaskStop`). Useful result received: stop it, even with a child process. Claude Code only: if the two tools are deferred, load them with `ToolSearch`; in the other agents, use whatever the session has.
2. **Processes you started:** `ss -ltnp` on the ports used, `ps -eo pid,etime,args` and `jobs`; end them by PID. A dev server the user is testing stays; preview, headless and watcher processes you started go.
3. **Monitors and tabs** you opened: stop the ones that have served their purpose and close the tabs.
4. Check again and say in one line what you stopped and what stayed on purpose.
5. Every subagent briefing says to shut down what it started before returning.

The user said it froze ("travou"): stop immediately and explain in one line. Real work still in progress: do not stop, and say which.

## Task list

The visible list follows the real work. When you finish a step, update it along with the next tool call. Plan changed: rewrite the list. Before a PR, merge or message, check it; at the end, everything completed.
